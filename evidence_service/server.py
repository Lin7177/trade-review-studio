from __future__ import annotations

import argparse
import hashlib
import ipaddress
import json
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, urlparse

from evidence_service.compactor import CompactionError, compact_report
from evidence_service.market_data import CatalogError, NautilusMin01Catalog, resolve_catalog
from evidence_service.single_t3 import analyze_single_t3
from evidence_service.store import EvidenceStore, EvidenceStoreError

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
ALLOWED_ORIGINS = {"http://localhost:3000", "http://127.0.0.1:3000"}
MAX_REQUEST_BYTES = 16_384


def _is_loopback_host(value: str | None) -> bool:
    """Accept only local Host headers; direct in-process tests may omit Host."""

    if not value:
        return True
    try:
        hostname = urlparse(f"//{value}").hostname
    except ValueError:
        return False
    if not hostname:
        return False
    if hostname.lower() == "localhost":
        return True
    try:
        return ipaddress.ip_address(hostname).is_loopback
    except ValueError:
        return False


class ReportSession:
    """Thread-safe active report pointer for the localhost-only review service."""

    def __init__(self, report_dir: str | Path | None = None):
        self._lock = threading.RLock()
        self._store: EvidenceStore | None = EvidenceStore(report_dir) if report_dir else None
        self._report_dir: Path | None = Path(report_dir).resolve() if report_dir else None
        self._market = self._open_market(self._report_dir)
        self._analysis_cache: dict[tuple[str, str], dict[str, Any]] = {}

    @staticmethod
    def _open_market(report_dir: Path | None) -> NautilusMin01Catalog | None:
        if report_dir is None:
            return None
        root = resolve_catalog(report_dir)
        if root is None:
            return None
        try:
            return NautilusMin01Catalog(root)
        except CatalogError:
            return None

    def close(self) -> None:
        with self._lock:
            if self._store:
                self._store.close()
            self._store = None
            self._market = None
            self._analysis_cache.clear()

    def _query(self, fn: Callable[[EvidenceStore], Any]) -> Any:
        with self._lock:
            if self._store is None:
                raise EvidenceStoreError("active report has no structured diagnostics")
            return fn(self._store)

    def manifest(self):
        return self._query(lambda store: store.manifest())

    def overview(self, start, end):
        return self._query(lambda store: store.overview(start, end))

    def node_summary(self, start, end):
        return self._query(lambda store: store.node_summary(start, end))

    def reduce_summary(self, start, end):
        return self._query(lambda store: store.reduce_summary(start, end))

    def single_t3(self, start: str | None, end: str | None) -> dict[str, Any]:
        key = (start or "", end or "")
        with self._lock:
            if self._store is None:
                raise EvidenceStoreError("single-T3 analysis requires structured diagnostics")
            cached = self._analysis_cache.get(key)
            if cached is not None:
                return cached
            cache_path = self._single_t3_cache_path(*key)
            if cache_path.is_file():
                try:
                    cached = json.loads(cache_path.read_text(encoding="utf-8"))
                    if cached.get("schemaVersion") == "1.0.0":
                        self._analysis_cache[key] = cached
                        return cached
                except (OSError, UnicodeError, json.JSONDecodeError, AttributeError):
                    pass
            result = analyze_single_t3(self._store, start, end, self._market)
            self._analysis_cache[key] = result
            try:
                cache_path.parent.mkdir(parents=True, exist_ok=True)
                temp_path = cache_path.with_suffix(".tmp")
                temp_path.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
                temp_path.replace(cache_path)
            except OSError:
                pass
            return result

    def _single_t3_cache_path(self, start: str, end: str) -> Path:
        market_fingerprint = "unavailable"
        if self._market is not None:
            market_fingerprint = str(self._market.manifest_info().get("catalog_fingerprint", "unknown"))
        report_fingerprint = str(self._store.catalog.get("source_manifest_sha256", "unknown")) if self._store else "none"
        trade_stat = self.account_trade_path().stat()
        raw_key = json.dumps({
            "analysis": "single-t3-v1", "report": report_fingerprint,
            "accountTrade": [trade_stat.st_size, trade_stat.st_mtime_ns],
            "market": market_fingerprint, "start": start, "end": end,
        }, sort_keys=True).encode()
        digest = hashlib.sha256(raw_key).hexdigest()
        return Path(__file__).resolve().parents[1] / ".cache" / "path_analysis" / f"{digest}.json"

    def market_manifest(self) -> dict[str, Any]:
        with self._lock:
            if self._market is None:
                return {"schemaVersion": "1.0.0", "evidence": "Unavailable", "available": False}
            return {"schemaVersion": "1.0.0", "evidence": "Observed", "available": True, **self._market.manifest_info()}

    def status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "status": "ok",
                "schemaVersion": "1.0.0",
                "mode": "local-readonly",
                "reportPath": str(self._report_dir) if self._report_dir else None,
                "diagnosticsAvailable": self._store is not None,
                "marketAvailable": self._market is not None,
            }

    def account_trade_path(self) -> Path:
        with self._lock:
            if self._report_dir is None:
                raise EvidenceStoreError("no active report")
            path = self._report_dir / "account_trade.csv"
            if not path.is_file():
                raise EvidenceStoreError("active report is missing account_trade.csv")
            return path

    def open_report(self, raw_path: str) -> dict[str, Any]:
        report_dir = Path(raw_path.strip().strip('"')).expanduser().resolve()
        if not report_dir.is_dir():
            raise EvidenceStoreError(f"report directory does not exist: {report_dir}")
        trade_path = report_dir / "account_trade.csv"
        if not trade_path.is_file():
            raise EvidenceStoreError("report directory is missing account_trade.csv")

        manifest_path = report_dir / "back_diag" / "review_run_manifest.json"
        diagnostics_available = manifest_path.is_file()
        with self._lock:
            old_store, old_report_dir, old_market = self._store, self._report_dir, self._market
            same_report = old_report_dir == report_dir
            if same_report and old_store:
                old_store.close()
                self._store = None
            try:
                new_store = None
                if diagnostics_available:
                    try:
                        new_store = EvidenceStore(report_dir)
                    except EvidenceStoreError:
                        compact_report(report_dir)
                        new_store = EvidenceStore(report_dir)
                self._store = new_store
                self._report_dir = report_dir
                self._market = self._open_market(report_dir)
                self._analysis_cache.clear()
                if old_store and not same_report:
                    old_store.close()
            except (CompactionError, EvidenceStoreError, OSError) as exc:
                if same_report:
                    try:
                        self._store = EvidenceStore(old_report_dir) if old_report_dir else None
                    except Exception:
                        self._store = None
                else:
                    self._store = old_store
                    self._market = old_market
                self._report_dir = old_report_dir
                raise EvidenceStoreError(f"cannot open report: {exc}") from exc

            manifest = new_store.manifest() if new_store else None
            return {
                "schemaVersion": "1.0.0",
                "reportPath": str(report_dir),
                "reportName": report_dir.name,
                "accountTradeFile": trade_path.name,
                "accountTradeBytes": trade_path.stat().st_size,
                "diagnosticsAvailable": diagnostics_available,
                "marketAvailable": self._market is not None,
                "reviewMode": "complete" if diagnostics_available else "csv_only",
                "manifest": manifest,
            }


def make_handler(store):
    class Handler(BaseHTTPRequestHandler):
        def _guard_local_request(self) -> bool:
            """Block non-local callers and untrusted browser origins.

            The service is intentionally a localhost-only reader.  A normal
            CLI request has no ``Origin`` header and is allowed; browser
            requests must come from one of the explicitly trusted local UI
            origins.  Host validation is kept at the HTTP boundary so a
            forwarded/publicly bound server cannot be used to switch the
            active report from another machine.
            """

            if not _is_loopback_host(self.headers.get("Host")):
                self._send(403, {
                    "error": "NON_LOOPBACK_HOST",
                    "message": "evidence service accepts loopback Host headers only",
                })
                return False
            origin = self.headers.get("Origin")
            if origin and origin not in ALLOWED_ORIGINS:
                self._send(403, {
                    "error": "UNTRUSTED_ORIGIN",
                    "message": "browser Origin is not an approved local Trade Review Studio origin",
                })
                return False
            return True

        def _send(self, status: int, payload: dict):
            raw = json.dumps(payload, ensure_ascii=False, default=str).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            origin = self.headers.get("Origin")
            if origin in ALLOWED_ORIGINS:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.end_headers()
            self.wfile.write(raw)

        def _send_file(self, status: int, path: Path, content_type: str):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(path.stat().st_size))
            self.send_header("Content-Disposition", f'inline; filename="{path.name}"')
            origin = self.headers.get("Origin")
            if origin in ALLOWED_ORIGINS:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.end_headers()
            with path.open("rb") as source:
                while chunk := source.read(1024 * 1024):
                    self.wfile.write(chunk)

        def do_OPTIONS(self):
            if not self._guard_local_request():
                return
            self.send_response(204)
            origin = self.headers.get("Origin")
            if origin in ALLOWED_ORIGINS:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()

        def do_POST(self):
            if not self._guard_local_request():
                return
            if urlparse(self.path).path != "/api/v1/open-report" or not hasattr(store, "open_report"):
                self._send(404, {"error": "NOT_FOUND"})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length < 1 or length > MAX_REQUEST_BYTES:
                    self._send(400, {"error": "INVALID_REQUEST", "message": "invalid request size"})
                    return
                payload = json.loads(self.rfile.read(length))
                report_path = payload.get("reportPath") if isinstance(payload, dict) else None
                if not isinstance(report_path, str) or not report_path.strip():
                    self._send(400, {"error": "INVALID_REPORT_PATH", "message": "reportPath is required"})
                    return
                self._send(200, store.open_report(report_path))
            except (json.JSONDecodeError, UnicodeDecodeError):
                self._send(400, {"error": "INVALID_JSON"})
            except EvidenceStoreError as exc:
                self._send(409, {"error": "REPORT_UNAVAILABLE", "message": str(exc)})
            except Exception as exc:
                self._send(500, {"error": "OPEN_REPORT_FAILED", "message": str(exc)})

        def do_GET(self):
            if not self._guard_local_request():
                return
            parsed = urlparse(self.path)
            query = parse_qs(parsed.query)
            start = query.get("start", [None])[0]
            end = query.get("end", [None])[0]
            if any(value and not DATE_RE.match(value) for value in (start, end)):
                self._send(400, {"error": "INVALID_DATE", "message": "dates must use YYYY-MM-DD"})
                return
            try:
                if parsed.path == "/health":
                    payload = store.status() if hasattr(store, "status") else {"status": "ok", "schemaVersion": "1.0.0", "mode": "local-readonly"}
                elif parsed.path == "/api/v1/account-trade":
                    if not hasattr(store, "account_trade_path"):
                        self._send(404, {"error": "NOT_FOUND"})
                        return
                    self._send_file(200, store.account_trade_path(), "text/csv; charset=utf-8")
                    return
                elif parsed.path == "/api/v1/manifest":
                    payload = store.manifest()
                elif parsed.path == "/api/v1/overview":
                    payload = store.overview(start, end)
                elif parsed.path == "/api/v1/nodes":
                    payload = {"schemaVersion": "1.0.0", "evidence": "Observed", "rows": store.node_summary(start, end)}
                elif parsed.path == "/api/v1/reduce":
                    payload = {"schemaVersion": "1.0.0", "evidence": "Observed", "rows": store.reduce_summary(start, end)}
                elif parsed.path == "/api/v1/market-manifest":
                    if not hasattr(store, "market_manifest"):
                        self._send(404, {"error": "NOT_FOUND"})
                        return
                    payload = store.market_manifest()
                elif parsed.path == "/api/v1/path-analysis/single-t3":
                    if not hasattr(store, "single_t3"):
                        self._send(404, {"error": "NOT_FOUND"})
                        return
                    payload = store.single_t3(start, end)
                else:
                    self._send(404, {"error": "NOT_FOUND"})
                    return
                self._send(200, payload)
            except EvidenceStoreError as exc:
                self._send(409, {"error": "EVIDENCE_UNAVAILABLE", "message": str(exc)})
            except Exception as exc:
                self._send(500, {"error": "QUERY_FAILED", "message": str(exc)})

        def log_message(self, _format, *args):
            return

    return Handler


def serve(report_dir: str | None, host: str = "127.0.0.1", port: int = 43121):
    store = ReportSession(report_dir)
    server = ThreadingHTTPServer((host, port), make_handler(store))
    try:
        server.serve_forever()
    finally:
        store.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="Local read-only cb_intraday_rank_t0 evidence API")
    parser.add_argument("--report-dir")
    parser.add_argument("--host", default="127.0.0.1", choices=["127.0.0.1"])
    parser.add_argument("--port", type=int, default=43121)
    args = parser.parse_args()
    serve(args.report_dir, args.host, args.port)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
