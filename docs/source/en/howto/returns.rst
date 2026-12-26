==================
Computing returns
==================

**Goal**: derive returns from prices without contaminating them with ex-rights
events.

The conclusion first: **returns require adjusted prices**. With unadjusted prices,
every dividend and bonus issue becomes a fake decline.

A concrete example
==================

``600000.XSHG`` went ex-dividend on 2024-07-18, paying 0.321 per share. Put the
two bases side by side:

.. code-block:: python

    import pandas as pd
    from libfinance import get_price

    raw = get_price(["600000.XSHG"], "2024-07-15", "2024-07-22",
                    adjust_type="none")["close"].droplevel(0)
    adj = get_price(["600000.XSHG"], "2024-07-15", "2024-07-22")["close"].droplevel(0)

    out = pd.DataFrame({"raw": raw, "adjusted": adj})
    out["raw_return"] = out["raw"].pct_change()
    out["adjusted_return"] = out["adjusted"].pct_change()

.. code-block:: text

                 raw  adjusted  raw_return  adjusted_return
    datetime
    2024-07-15  8.88  8.564681         NaN              NaN
    2024-07-16  8.86  8.545392   -0.002252        -0.002252
    2024-07-17  9.04  8.719000    0.020316         0.020316
    2024-07-18  8.77  8.770000   -0.029867         0.005849     <- ex-date
    2024-07-19  8.73  8.730000   -0.004561        -0.004561
    2024-07-22  8.58  8.580000   -0.017182        -0.017182

Look at 2024-07-18: unadjusted says **down 2.99%**, adjusted says **up 0.58%**.

It actually went up. Almost all of that 2.99% "decline" is the 0.321 paid out —
money moved from the share price into shareholders' pockets, not a loss.

Every other day the two agree **exactly** — adjustment only changes returns on days
with events.

Multiple stocks
===============

Prices come back with a two-level index; ``unstack`` to a wide frame and compute:

.. code-block:: python

    from libfinance import get_price

    close = get_price(["000001.XSHE", "600000.XSHG"],
                      "2024-03-01", "2024-03-08")["close"]
    wide = close.unstack("order_book_id")
    returns = wide.pct_change()

.. code-block:: text

    >>> wide
    order_book_id  000001.XSHE  600000.XSHG
    datetime
    2024-03-01         10.49         7.11
    2024-03-04         10.33         7.07
    2024-03-05         10.43         7.16
    2024-03-06         10.33         7.12
    2024-03-07         10.38         7.14
    2024-03-08         10.38         7.12

    >>> returns
    order_book_id  000001.XSHE  600000.XSHG
    datetime
    2024-03-01             NaN          NaN
    2024-03-04       -0.015253    -0.005626
    2024-03-05        0.009681     0.012730
    2024-03-06       -0.009588    -0.005587
    2024-03-07        0.004840     0.002809
    2024-03-08        0.000000    -0.002801

Common mistakes
===============

.. list-table::
    :header-rows: 1
    :widths: 34 66

    *   - Practice
        - Note
    *   - Using ``close * volume`` as turnover
        - **Don't.** Use the ``turnover`` column. Under adjustment both ``close``
          and ``volume`` are rescaled; the product is conserved, but the column is
          already there
    *   - Forward adjustment over long spans
        - Forward adjustment is anchored to ``end_date``, so **a different
          end_date can shift the whole series**. For an equity
          curve that does not move under you, use ``adjust_type="post"``
    *   - Suspended days
        - Kept by default (zero volume), producing zero returns. Pass
          ``skip_suspended=True`` to drop them
    *   - First row is ``NaN``
        - Normal for ``pct_change()``; use ``.dropna()``

For a few stocks with early corporate actions that cannot be priced, the level of the
back-adjusted price is affected but returns are not; see :doc:`../data/price`.
