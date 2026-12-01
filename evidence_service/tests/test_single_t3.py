from evidence_service.single_t3 import StrictEpisode, classify_market_path, next_node_after


def test_actual_fill_normalized_return_math():
    episode = StrictEpisode(
        episode_id="e1", trade_date="2026-01-05", instrument_id="123001.SZ", entry_node=0,
        entry_fill_time="2026-01-05 10:01:00", entry_fill_price=100.0,
        exit_fill_time="2026-01-05 10:05:00", exit_fill_price=99.0, quantity=100,
        entry_fee=1.0, exit_fee=1.0, evaluation_time="2026-01-05 10:04:00",
        policy_name="p", policy_version="1", policy_params_hash="h", reason_codes=("CUT",),
    )
    assert episode.gross_pnl == -100
    assert episode.net_pnl == -102
    assert episode.gross_return == -0.01
    assert episode.net_return == -0.0102


def test_market_quadrants_keep_neutral_and_missing_separate():
    assert classify_market_path(-0.01, -0.02, 0.001) == "next_down_eod_down"
    assert classify_market_path(0.01, 0.02, 0.001) == "next_up_eod_up"
    assert classify_market_path(0.0005, 0.02, 0.001) == "neutral"
    assert classify_market_path(None, 0.02, 0.001) == "missing"


def test_next_node_is_strictly_after_t3_fill():
    assert next_node_after("10:01") == "10:10"
    assert next_node_after("13:01") == "13:10"
    assert next_node_after("14:21") is None
