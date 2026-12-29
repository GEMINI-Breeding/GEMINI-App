from gemi_agent.traversal import passes_advance_right


def p(a, b):
    return {"start_latlon": list(a), "end_latlon": list(b)}


def test_passes_advancing_east_while_driving_north_are_to_the_right():
    # Pass 1 north, the next passes 2 m further east each: to the right of travel.
    d = 2 / 111_320
    ps = [p((38.0, -121.0), (38.001, -121.0)), p((38.001, -121.0 + d), (38.0, -121.0 + d)),
          p((38.0, -121.0 + 2 * d), (38.001, -121.0 + 2 * d))]
    assert passes_advance_right(ps) is True


def test_advancing_west_is_left_and_no_gps_is_unknown():
    d = 2 / 111_320
    ps = [p((38.0, -121.0), (38.001, -121.0)), p((38.001, -121.0 - d), (38.0, -121.0 - d))]
    assert passes_advance_right(ps) is False
    assert passes_advance_right([{"start_latlon": None, "end_latlon": None}, p((1, 1), (1, 2))]) is None
