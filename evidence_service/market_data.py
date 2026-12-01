"""Read-only access to the Nautilus ``min01`` Parquet catalog.

The evidence service deliberately keeps this module small and boring.  A
catalog is treated as an immutable source of market facts; this reader never
writes to it, normalises timestamps to another timezone, or silently picks a
different instrument when an id is ambiguous.

Nautilus stores prices and sizes as fixed-point binary integers.  Legacy
catalogs use unsigned i64 values scaled by ``1e9``; current catalogs declare
signed i128 values scaled by ``1e16`` in their Parquet metadata.  The integer event
timestamps are also intentionally interpreted as *naive market-clock* values:
the encoded ``09:30`` is the market's 09:30, not a UTC instant to convert to
Asia/Shanghai (or any other timezone).
"""

from __future__ import annotations

import hashlib
import json
import os
import re
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any, Mapping, Sequence

import pyarrow as pa
import pyarrow.parquet as pq


CATALOG_BAR_SUFFIX = ".VA-1-MINUTE-LAST-EXTERNAL"
LEGACY_FIXED_WIDTH = 8
LEGACY_FIXED_SCALE = 1_000_000_000.0
I128_FIXED_WIDTH = 16
I128_FIXED_SCALE = 10_000_000_000_000_000.0
PRICE_COLUMNS = ("open", "high", "low", "close", "volume")
TIMESTAMP_COLUMNS = ("ts_event", "ts_init")
REQUIRED_COLUMNS = PRICE_COLUMNS + TIMESTAMP_COLUMNS

# Explicit locations are intentionally last-resort fallbacks.  A source
# manifest (when it points at an existing path) always wins over discovery.
# Course copy: use manifest/configuration/discovery; no developer machine paths.
_DEFAULT_CATALOGS: tuple[Path, ...] = ()


class CatalogError(RuntimeError):
    """Base error raised for malformed or unavailable market catalogs."""


class CatalogNotFoundError(FileNotFoundError, CatalogError):
    """The requested catalog/instrument is not present."""


class CatalogValidationError(ValueError, CatalogError):
    """Catalog metadata or schema does not match the Nautilus min01 contract."""


class AmbiguousCatalogError(CatalogValidationError):
    """More than one catalog candidate matched an instrument id."""


@dataclass(frozen=True)
class MarketBar:
    """One decoded min01 bar in market-clock time.

    ``hhmm`` is the compact four-character market-clock representation (for
    example ``"1300"``).  ``timestamp`` is a naive :class:`datetime`; it is
    provided for callers that need a sortable timestamp but must not be
    timezone-converted.  Numeric prices retain the catalog's ``/1e9`` scale.
    """

    instrument_id: str
    trade_date: str
    hhmm: str
    open: float
    high: float
    low: float
    close: float
    volume: float
    ts_event: int
    ts_init: int
    timestamp: datetime
    bar_type: str

    @property
    def date(self) -> str:
        """Alias useful to JSON/API consumers."""

        return self.trade_date

    @property
    def time(self) -> str:
        """Colon-formatted market time (``HH:MM``), still timezone-naive."""

        return f"{self.hhmm[:2]}:{self.hhmm[2:]}"

    @property
    def ts(self) -> datetime:
        """Compatibility alias for callers that use Nautilus' ``ts`` name."""

        return self.timestamp

    @property
    def catalog_instrument_id(self) -> str:
        """The Nautilus instrument id, including its ``.VA`` suffix."""

        return f"{self.instrument_id}.VA"

    def as_dict(self) -> dict[str, Any]:
        """Return a JSON-friendly representation without changing clock time."""

        return {
            "instrument_id": self.instrument_id,
            "catalog_instrument_id": self.catalog_instrument_id,
            "trade_date": self.trade_date,
            "date": self.trade_date,
            "hhmm": self.hhmm,
            "time": self.time,
            "open": self.open,
            "high": self.high,
            "low": self.low,
            "close": self.close,
            "volume": self.volume,
            "ts_event": self.ts_event,
            "ts_init": self.ts_init,
            "ts": self.timestamp.isoformat(sep=" "),
            "timestamp": self.timestamp.isoformat(sep=" "),
            "bar_type": self.bar_type,
        }

    def to_dict(self) -> dict[str, Any]:
        """Alias for callers that conventionally use ``to_dict``."""

        return self.as_dict()

    def __getitem__(self, key: str) -> Any:
        """Allow lightweight dict-style access in API adapters/tests."""

        return self.as_dict()[key]


@dataclass(frozen=True)
class _InstrumentSpec:
    report_instrument: str
    catalog_instrument: str
    bar_type: str
    directory: Path
    files: tuple[Path, ...]
    metadata: Mapping[str, str]


def _metadata_text(metadata: Mapping[Any, Any] | None) -> dict[str, str]:
    """Decode Parquet metadata keys/values to ordinary strings."""

    if not metadata:
        return {}
    result: dict[str, str] = {}
    for key, value in metadata.items():
        if isinstance(key, bytes):
            key = key.decode("utf-8", errors="replace")
        if isinstance(value, bytes):
            value = value.decode("utf-8", errors="replace")
        result[str(key)] = str(value)
    return result


def _normalise_instrument(instrument_id: str) -> str:
    """Return the report-facing id (``128122.SZ``).

    Nautilus accepts/produces both ``128122.SZ`` in reports and
    ``128122.SZ.VA`` in the catalog.  A full bar type is accepted as a
    convenience, but all forms are reduced to one canonical lookup key.
    """

    raw = str(instrument_id).strip().strip('"').strip("'")
    if not raw:
        raise ValueError("instrument_id is empty")
    if raw.endswith(CATALOG_BAR_SUFFIX):
        raw = raw[: -len(CATALOG_BAR_SUFFIX)]
    if raw.endswith(".VA"):
        raw = raw[:-3]
    if not re.fullmatch(r"[^.\s]+\.(?:SZ|SH)", raw, flags=re.IGNORECASE):
        raise ValueError(f"invalid instrument_id: {instrument_id!r}")
    # Instrument ids in the repository are uppercase exchange codes.  Keep
    # the numeric symbol untouched while normalising the exchange suffix.
    symbol, exchange = raw.rsplit(".", 1)
    return f"{symbol}.{exchange.upper()}"


def _normalise_date(value: date | datetime | str) -> date:
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            raise ValueError("market-clock datetime must be timezone-naive")
        return value.date()
    if isinstance(value, date):
        return value
    raw = str(value).strip()
    if not raw:
        raise ValueError("trade_date is empty")
    # Date-only strings are the normal API form.  Accept an ISO datetime as a
    # convenience while rejecting an explicit timezone to prevent conversion.
    try:
        if "T" in raw or " " in raw:
            parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            if parsed.tzinfo is not None:
                raise ValueError("market-clock datetime must be timezone-naive")
            return parsed.date()
        return date.fromisoformat(raw)
    except ValueError as exc:
        raise ValueError(f"invalid trade_date: {value!r}") from exc


def _normalise_hhmm(value: str | int | time | datetime) -> str:
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            raise ValueError("market-clock datetime must be timezone-naive")
        hour, minute = value.hour, value.minute
    elif isinstance(value, time):
        if value.tzinfo is not None:
            raise ValueError("market-clock time must be timezone-naive")
        hour, minute = value.hour, value.minute
    else:
        raw = str(value).strip()
        # Accept 930, 0930, 9:30 and 09:30:00.  Seconds are intentionally
        # ignored because min01 lookup is at minute resolution.
        match = re.fullmatch(r"(\d{1,2})(?::|-)?(\d{2})(?::\d{2}(?:\.\d+)?)?", raw)
        if not match:
            raise ValueError(f"invalid hhmm: {value!r}")
        hour, minute = int(match.group(1)), int(match.group(2))
    if not 0 <= hour <= 23 or not 0 <= minute <= 59:
        raise ValueError(f"invalid hhmm: {value!r}")
    return f"{hour:02d}{minute:02d}"


def _naive_datetime_from_ns(value: int) -> datetime:
    """Decode an event timestamp without assigning or converting a timezone."""

    return datetime(1970, 1, 1) + timedelta(microseconds=int(value) / 1_000)


def _ns_from_naive_datetime(value: datetime) -> int:
    if value.tzinfo is not None:
        raise ValueError("market-clock datetime must be timezone-naive")
    # datetime subtraction is timezone-neutral for two naive values.  Using it
    # instead of datetime.timestamp avoids the host machine's local timezone.
    delta = value - datetime(1970, 1, 1)
    return int(delta.total_seconds() * 1_000_000_000)


def _decode_fixed_size(value: Any) -> float:
    """Decode one declared Nautilus little-endian fixed-point value."""

    if isinstance(value, memoryview):
        value = value.tobytes()
    elif isinstance(value, bytearray):
        value = bytes(value)
    if not isinstance(value, bytes) or len(value) not in (LEGACY_FIXED_WIDTH, I128_FIXED_WIDTH):
        raise CatalogValidationError(
            f"expected fixed_size_binary[8|16] value, got {type(value).__name__}"
        )
    if len(value) == I128_FIXED_WIDTH:
        return int.from_bytes(value, byteorder="little", signed=True) / I128_FIXED_SCALE
    return int.from_bytes(value, byteorder="little", signed=False) / LEGACY_FIXED_SCALE


def _read_source_manifest(source_manifest: Any) -> tuple[dict[str, Any], Path | None]:
    """Load a manifest mapping and return it with the path it came from."""

    if source_manifest is None:
        return {}, None
    if isinstance(source_manifest, Mapping):
        return dict(source_manifest), None
    path = Path(str(source_manifest)).expanduser()
    if not path.is_file():
        return {}, None
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError):
        return {}, path
    return (dict(payload) if isinstance(payload, Mapping) else {}), path


def _manifest_catalog_value(manifest: Mapping[str, Any]) -> str | None:
    """Find catalog_path across the few manifest shapes used by the service."""

    for key in ("catalog_path", "catalogPath", "catalog"):
        value = manifest.get(key)
        if isinstance(value, (str, os.PathLike)) and str(value).strip():
            return str(value)
    for key in ("config", "run_config", "runtime", "parameters"):
        nested = manifest.get(key)
        if isinstance(nested, Mapping):
            value = _manifest_catalog_value(nested)
            if value:
                return value
    return None


def _catalog_root(path: Path) -> Path | None:
    """Normalise a catalog root or its ``data/bar`` directory."""

    path = path.expanduser()
    if path.is_dir() and (path / "data" / "bar").is_dir():
        return path.resolve()
    if path.is_dir() and path.name.lower() == "bar" and path.parent.name.lower() == "data":
        return path.parent.parent.resolve()
    # A caller may provide the path before it has been mounted.  Do not return
    # a non-existent candidate from discovery.
    return None


def resolve_catalog(report_dir: str | Path | None = None, source_manifest: Any = None) -> Path | None:
    """Resolve a usable min01 catalog using manifest-first discovery.

    ``source_manifest`` may be a manifest path or an already loaded mapping.
    If it is omitted and ``report_dir`` is supplied, the conventional
    ``back_diag/review_run_manifest.json`` is consulted.  A stale manifest path
    is not fatal: known sibling/default locations are then tried.  ``None`` is
    returned when no candidate has the required ``data/bar`` shape.
    """

    report_path = Path(report_dir).expanduser().resolve() if report_dir else None
    manifest_path: Path | None = None
    manifest: dict[str, Any] = {}
    if source_manifest is not None:
        manifest, manifest_path = _read_source_manifest(source_manifest)
    if not manifest and report_path:
        for candidate in (
            report_path / "back_diag" / "review_run_manifest.json",
            report_path / "review_run_manifest.json",
        ):
            if candidate.is_file():
                manifest, manifest_path = _read_source_manifest(candidate)
                break

    candidates: list[Path] = []

    def add(path: Path | str, *, relative_to: Path | None = None) -> None:
        candidate = Path(path).expanduser()
        if not candidate.is_absolute() and relative_to:
            candidate = relative_to / candidate
        candidate_root = _catalog_root(candidate)
        if candidate_root and candidate_root not in candidates:
            candidates.append(candidate_root)

    manifest_catalog = _manifest_catalog_value(manifest)
    if manifest_catalog:
        # Manifest paths are commonly absolute; relative paths are relative to
        # the manifest's directory (or report directory when supplied).
        relative_base = manifest_path.parent if manifest_path else report_path
        add(manifest_catalog, relative_to=relative_base)
        # Some run manifests are nested below the report directory but still
        # document paths relative to that report root.  Try both interpretations
        # without allowing a stale path to suppress sibling discovery.
        if report_path and relative_base and report_path != relative_base:
            add(manifest_catalog, relative_to=report_path)

    # Explicit environment configuration is useful in deployments and remains
    # lower priority than an existing source-manifest path.
    for env_name in ("NAUTILUS_MIN01_CATALOG", "NAUTILUS_CATALOG_PATH", "E2C_CATALOG_MIN01"):
        value = os.environ.get(env_name)
        if value:
            add(value)
    root_env = os.environ.get("E2C_CATALOG_ROOT")
    if root_env:
        add(Path(root_env) / "min01")

    # Look beside the report and each ancestor for the sibling layout used by
    # local evidence runs.  This also covers a checked-out project copied next
    # to a ``nautilus_data`` directory.
    if report_path:
        ancestors = [report_path, *report_path.parents]
        for ancestor in ancestors:
            add(ancestor / "nautilus_data" / "catalog" / "min01")
            add(ancestor / "catalog" / "min01")
    for default in _DEFAULT_CATALOGS:
        add(default)
    return candidates[0] if candidates else None


class NautilusMin01Catalog:
    """Read-only, metadata-validating min01 catalog reader.

    The cache is deliberately keyed by ``(instrument, trade_date)``.  It keeps
    repeated node lookups inexpensive while avoiding a two-year, all-symbol
    DataFrame in the evidence service process.
    """

    def __init__(self, catalog_root: str | Path):
        root = _catalog_root(Path(catalog_root))
        if root is None:
            raise CatalogNotFoundError(f"invalid Nautilus min01 catalog: {catalog_root}")
        self.catalog_root = root
        self.bar_root = root / "data" / "bar"
        self._instrument_cache: dict[str, _InstrumentSpec] = {}
        self._date_cache: dict[tuple[str, str], tuple[MarketBar, ...]] = {}
        self._manifest_info_cache: dict[str, Any] | None = None

    @property
    def instrument_cache(self) -> Mapping[str, _InstrumentSpec]:
        """Read-only view of validated instrument candidates (diagnostic use)."""

        return self._instrument_cache

    @property
    def date_cache(self) -> Mapping[tuple[str, str], tuple[MarketBar, ...]]:
        """Read-only view of decoded day slices (diagnostic use)."""

        return self._date_cache

    def _find_instrument(self, instrument_id: str) -> _InstrumentSpec:
        report_id = _normalise_instrument(instrument_id)
        cached = self._instrument_cache.get(report_id)
        if cached is not None:
            return cached

        expected_bar_type = f"{report_id}{CATALOG_BAR_SUFFIX}"
        expected_catalog_id = f"{report_id}.VA"
        # Match case-insensitively so a Windows checkout cannot hide duplicate
        # directories behind casing differences.
        candidates = sorted(
            (
                child
                for child in self.bar_root.iterdir()
                if child.is_dir() and child.name.lower() == expected_bar_type.lower()
            ),
            key=lambda path: str(path).lower(),
        )
        if not candidates:
            raise CatalogNotFoundError(
                f"instrument {report_id} has no unique catalog directory under {self.bar_root}"
            )
        if len(candidates) != 1:
            raise AmbiguousCatalogError(
                f"instrument {report_id} has {len(candidates)} catalog candidates: "
                + ", ".join(str(path) for path in candidates)
            )
        directory = candidates[0]
        files = tuple(sorted(directory.glob("*.parquet")))
        if not files:
            raise CatalogNotFoundError(f"catalog directory has no parquet files: {directory}")

        metadata: dict[str, str] = {}
        for file_path in files:
            metadata, schema = self._validate_file(
                file_path,
                expected_catalog_id=expected_catalog_id,
                expected_bar_type=expected_bar_type,
                prior_metadata=metadata,
            )
        spec = _InstrumentSpec(
            report_instrument=report_id,
            catalog_instrument=expected_catalog_id,
            bar_type=expected_bar_type,
            directory=directory,
            files=files,
            metadata=metadata,
        )
        self._instrument_cache[report_id] = spec
        return spec

    @staticmethod
    def _validate_file(
        file_path: Path,
        *,
        expected_catalog_id: str,
        expected_bar_type: str,
        prior_metadata: Mapping[str, str],
    ) -> tuple[dict[str, str], pa.Schema]:
        try:
            parquet = pq.ParquetFile(file_path)
            schema = parquet.schema_arrow
            metadata = _metadata_text(parquet.metadata.metadata)
        except Exception as exc:  # pyarrow emits several exception classes by version
            raise CatalogValidationError(f"cannot inspect parquet metadata: {file_path}") from exc

        if metadata.get("bar_type") != expected_bar_type:
            raise CatalogValidationError(
                f"{file_path} metadata bar_type={metadata.get('bar_type')!r}; "
                f"expected {expected_bar_type!r}"
            )
        if metadata.get("instrument_id") != expected_catalog_id:
            raise CatalogValidationError(
                f"{file_path} metadata instrument_id={metadata.get('instrument_id')!r}; "
                f"expected {expected_catalog_id!r}"
            )
        for column in REQUIRED_COLUMNS:
            field = schema.field(column) if column in schema.names else None
            if field is None:
                raise CatalogValidationError(f"{file_path} is missing required column {column!r}")
            if column in PRICE_COLUMNS:
                field_type = field.type
                if not pa.types.is_fixed_size_binary(field_type) or field_type.byte_width not in (
                    LEGACY_FIXED_WIDTH,
                    I128_FIXED_WIDTH,
                ):
                    raise CatalogValidationError(
                        f"{file_path}.{column} must be fixed_size_binary[8|16], got {field_type}"
                    )
            elif not pa.types.is_integer(field.type):
                raise CatalogValidationError(
                    f"{file_path}.{column} must be an integer nanosecond column, got {field.type}"
                )
        # A multi-part instrument must be self-consistent; metadata drift is a
        # data-quality failure, never something to silently merge.
        width = schema.field("open").type.byte_width
        if width == I128_FIXED_WIDTH:
            expected_i128 = {
                "ohlcv_binary_width": "16",
                "ohlcv_encoding": "raw_fixed_i128_le",
                "raw_fixed_precision": "16",
                "raw_fixed_width": "16",
                "raw_fixed_encoding": "signed_twos_complement_le",
            }
            mismatches = [
                f"{key}={metadata.get(key)!r}"
                for key, expected in expected_i128.items()
                if metadata.get(key) != expected
            ]
            if mismatches:
                raise CatalogValidationError(
                    f"{file_path} has undeclared/invalid i128 encoding: " + ", ".join(mismatches)
                )
        for key in (
            "bar_type", "instrument_id", "ohlcv_binary_width", "ohlcv_encoding",
            "raw_fixed_precision", "raw_fixed_width", "raw_fixed_encoding",
        ):
            if prior_metadata and prior_metadata.get(key) != metadata.get(key):
                raise CatalogValidationError(f"metadata {key!r} differs between parquet parts")
        return metadata, schema

    def _read_day(self, spec: _InstrumentSpec, day: date) -> tuple[MarketBar, ...]:
        day_start = datetime.combine(day, time.min)
        next_day = day + timedelta(days=1)
        lower_ns = _ns_from_naive_datetime(day_start)
        upper_ns = _ns_from_naive_datetime(datetime.combine(next_day, time.min))
        rows: dict[int, MarketBar] = {}

        for file_path in spec.files:
            columns = list(REQUIRED_COLUMNS)
            try:
                # The filter is an optimisation only; older pyarrow versions or
                # unusual schemas may reject it, in which case we read and
                # filter in Python below.
                table = pq.read_table(
                    file_path,
                    columns=columns,
                    filters=[("ts_event", ">=", lower_ns), ("ts_event", "<", upper_ns)],
                )
            except Exception:
                table = pq.read_table(file_path, columns=columns)
            data = table.to_pydict()
            count = len(data.get("ts_event", ()))
            for index in range(count):
                ts_event = int(data["ts_event"][index])
                if ts_event < lower_ns or ts_event >= upper_ns:
                    continue
                timestamp = _naive_datetime_from_ns(ts_event)
                rows[ts_event] = MarketBar(
                    instrument_id=spec.report_instrument,
                    trade_date=timestamp.date().isoformat(),
                    hhmm=timestamp.strftime("%H%M"),
                    open=_decode_fixed_size(data["open"][index]),
                    high=_decode_fixed_size(data["high"][index]),
                    low=_decode_fixed_size(data["low"][index]),
                    close=_decode_fixed_size(data["close"][index]),
                    volume=_decode_fixed_size(data["volume"][index]),
                    ts_event=ts_event,
                    ts_init=int(data["ts_init"][index]),
                    timestamp=timestamp,
                    bar_type=spec.bar_type,
                )
        return tuple(rows[key] for key in sorted(rows))

    def _day(self, instrument_id: str, trade_date: date | datetime | str) -> tuple[MarketBar, ...]:
        report_id = _normalise_instrument(instrument_id)
        day = _normalise_date(trade_date)
        key = (report_id, day.isoformat())
        cached = self._date_cache.get(key)
        if cached is not None:
            return cached
        bars = self._read_day(self._find_instrument(report_id), day)
        self._date_cache[key] = bars
        return bars

    def get_bar(
        self,
        instrument_id: str,
        trade_date: date | datetime | str,
        hhmm: str | int | time | datetime,
    ) -> MarketBar | None:
        """Return one exact minute bar, or ``None`` when that minute is absent.

        Lookup is exact and intentionally does not implement nearest-minute or
        timezone conversion.  In particular, a business ``13:01`` BUY remains
        available as ``13:01``; the strategy's separate node contract may map
        it to its scheduled ``13:00`` node.
        """

        target = _normalise_hhmm(hhmm)
        for bar in self._day(instrument_id, trade_date):
            if bar.hhmm == target:
                return bar
        return None

    def get_window(
        self,
        instrument_id: str,
        trade_date: date | datetime | str,
        start_hhmm: str | int | time | datetime | None = None,
        end_hhmm: str | int | time | datetime | None = None,
        *,
        include_end: bool = True,
    ) -> list[MarketBar]:
        """Return sorted bars for one market day.

        ``start_hhmm``/``end_hhmm`` are inclusive by default because review
        nodes are minute labels.  ``include_end=False`` gives the conventional
        half-open interval.  Omitting both returns the complete available day.
        """

        bars = self._day(instrument_id, trade_date)
        if start_hhmm is None and end_hhmm is None:
            return list(bars)
        start = _normalise_hhmm(start_hhmm) if start_hhmm is not None else "0000"
        end = _normalise_hhmm(end_hhmm) if end_hhmm is not None else "2359"
        if start > end:
            raise ValueError("start_hhmm must not be after end_hhmm")
        if include_end:
            return [bar for bar in bars if start <= bar.hhmm <= end]
        return [bar for bar in bars if start <= bar.hhmm < end]

    def manifest_info(self) -> dict[str, Any]:
        """Return JSON-friendly catalog metadata and the discovery fingerprint."""

        if self._manifest_info_cache is not None:
            info = dict(self._manifest_info_cache)
            info["cache"] = {
                "instrument_entries": len(self._instrument_cache),
                "date_entries": len(self._date_cache),
            }
            return info
        names = sorted(
            child.name[: -len(CATALOG_BAR_SUFFIX)]
            for child in self.bar_root.iterdir()
            if child.is_dir() and child.name.lower().endswith(CATALOG_BAR_SUFFIX.lower())
        )
        digest = hashlib.sha256()
        file_count = 0
        total_bytes = 0
        for directory in sorted(self.bar_root.iterdir(), key=lambda path: path.name):
            if not directory.is_dir() or not directory.name.lower().endswith(CATALOG_BAR_SUFFIX.lower()):
                continue
            digest.update(directory.name.encode("utf-8"))
            for file_path in sorted(directory.glob("*.parquet")):
                try:
                    stat = file_path.stat()
                except OSError:
                    continue
                file_count += 1
                total_bytes += stat.st_size
                digest.update(file_path.name.encode("utf-8"))
                digest.update(str(stat.st_size).encode("ascii"))
                digest.update(str(stat.st_mtime_ns).encode("ascii"))
        info: dict[str, Any] = {
            "catalog_root": str(self.catalog_root),
            "catalog_path": str(self.catalog_root),
            "bar_root": str(self.bar_root),
            "instrument_count": len(names),
            "instruments": names,
            "bar_type_suffix": CATALOG_BAR_SUFFIX,
            "time_convention": "naive_market_clock",
            "timezone_conversion": False,
            "price_encoding": {
                "supported_profiles": [
                    {"type": "fixed_size_binary[8]", "signed": False, "endianness": "little", "scale": LEGACY_FIXED_SCALE},
                    {"type": "fixed_size_binary[16]", "signed": True, "endianness": "little", "scale": I128_FIXED_SCALE},
                ]
            },
            "file_count": file_count,
            "parquet_bytes": total_bytes,
            "catalog_fingerprint": digest.hexdigest(),
            "cache": {
                "instrument_entries": len(self._instrument_cache),
                "date_entries": len(self._date_cache),
            },
        }
        self._manifest_info_cache = info
        return dict(info)


# A short alias makes the class pleasant to use from small scripts while the
# explicit Nautilus name remains the public contract used by the service.
MarketDataReader = NautilusMin01Catalog


__all__ = [
    "AmbiguousCatalogError",
    "CatalogError",
    "CatalogNotFoundError",
    "CatalogValidationError",
    "MarketBar",
    "MarketDataReader",
    "NautilusMin01Catalog",
    "resolve_catalog",
]
