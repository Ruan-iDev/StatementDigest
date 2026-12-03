"""Square metre jobcard lines charge the measured area at the retail rate."""

from decimal import Decimal

from app.modules.cabinet.pricing import CatalogProduct, PriceLine, price_lines


def _product(**overrides) -> CatalogProduct:
    fields = dict(
        id=1,
        name="Oro Venato",
        family="square_meter",
        price_basis="square_meter",
        cut_and_edge=True,
        max_length_mm=Decimal("3200"),
        max_width_mm=Decimal("1830"),
        retail_price=Decimal("8100"),
    )
    fields.update(overrides)
    return CatalogProduct(**fields)


def test_a_square_metre_slab_shows_the_area_and_the_retail_rate():
    line = PriceLine(
        product_id=1,
        quantity=Decimal("1"),
        length_mm=Decimal("3200"),
        width_mm=Decimal("1830"),
    )
    rows, ex, vat, total = price_lines([line], {1: _product()}, True, Decimal("15"))
    assert len(rows) == 1
    row = rows[0]
    assert row.unit_label == "m²"
    assert row.quantity == Decimal("5.856")
    assert row.unit_price == Decimal("8100.00")
    assert row.line_ex_vat == Decimal("47433.60")
    assert row.vat_amount == Decimal("7115.04")
    assert row.line_total == Decimal("54548.64")
    assert ex == Decimal("47433.60")
    assert vat == Decimal("7115.04")
    assert total == Decimal("54548.64")


def test_square_metre_areas_of_the_same_product_are_added():
    lines = [
        PriceLine(product_id=1, quantity=Decimal("1"), length_mm=Decimal("1000"), width_mm=Decimal("1000")),
        PriceLine(product_id=1, quantity=Decimal("2"), length_mm=Decimal("500"), width_mm=Decimal("500")),
    ]
    rows, ex, _vat, _total = price_lines(lines, {1: _product(cut_and_edge=False)}, False, Decimal("15"))
    assert rows[0].quantity == Decimal("1.500")
    assert rows[0].unit_price == Decimal("8100.00")
    assert len(rows[0].pieces) == 2
    assert rows[0].pieces[0].length_mm == Decimal("1000")
    assert rows[0].pieces[1].quantity == Decimal("2.000")
    assert rows[0].line_total == Decimal("12150.00")
    assert ex == Decimal("12150.00")


def test_two_panels_use_their_own_area_when_they_share_one_sheet():
    line = PriceLine(
        product_id=1,
        quantity=Decimal("2"),
        length_mm=Decimal("900"),
        width_mm=Decimal("900"),
    )
    rows, ex, vat, total = price_lines(
        [line],
        {1: _product(price_basis="whole", cut_and_edge=True)},
        False,
        Decimal("15"),
    )
    assert rows[0].unit_label == "m²"
    assert rows[0].quantity == Decimal("1.620")
    assert rows[0].unit_price == Decimal("8100.00")
    assert [(piece.quantity, piece.length_mm, piece.width_mm) for piece in rows[0].pieces] == [
        (Decimal("2.000"), Decimal("900"), Decimal("900"))
    ]
    assert rows[0].line_ex_vat == Decimal("13122.00")
    assert rows[0].vat_amount == Decimal("0.00")
    assert rows[0].line_total == Decimal("13122.00")
    assert ex == Decimal("13122.00")
    assert vat == Decimal("0.00")
    assert total == Decimal("13122.00")


def test_cut_and_edge_timber_priced_per_square_metre_still_uses_the_sheet():
    product = _product(
        family="timber",
        name="Oak board",
        max_length_mm=Decimal("2750"),
        max_width_mm=Decimal("1830"),
        retail_price=Decimal("100"),
    )
    line = PriceLine(
        product_id=1,
        quantity=Decimal("1"),
        length_mm=Decimal("600"),
        width_mm=Decimal("400"),
    )
    rows, _ex, _vat, _total = price_lines([line], {1: product}, False, Decimal("0"))
    assert rows[0].unit_label == "sheets"
    assert rows[0].quantity == Decimal("1")
    assert rows[0].unit_price == Decimal("503.25")
