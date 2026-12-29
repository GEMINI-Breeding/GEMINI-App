from gemi_agent.field_tools import bed_axis_for


def test_bed_axis_follows_where_the_first_tier_is():
    # A field wider than its beds are long (Davis 2024: 120 m of beds, 72 m long):
    # the first tier at the south means north-south beds whatever the map's shape.
    assert bed_axis_for({"first_tier_at": "south"}) == "columns"
    assert bed_axis_for({"first_tier_at": "North"}) == "columns"
    assert bed_axis_for({"first_tier_at": "west"}) == "rows"
    assert bed_axis_for({}) == "auto"
    assert bed_axis_for({"first_tier_at": "south", "bed_axis": "rows"}) == "rows"
