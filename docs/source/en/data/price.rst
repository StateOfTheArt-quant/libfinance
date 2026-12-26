=========================
Prices and adjustment
=========================

:func:`~libfinance.get_price` returns daily bars. This chapter exists to make one
thing clear: **the prices you get are not necessarily the prices that traded.**

.. code-block:: python

    >>> from libfinance import get_price
    >>> get_price(["000001.XSHE"], "2024-03-01", "2024-03-06")

.. code-block:: text

                               open   high    low  close       volume      turnover  limit_up  limit_down
    order_book_id datetime
    000001.XSHE   2024-03-01  10.59  10.60  10.43  10.49  182810290.0  1.917689e+09     11.65        9.53
                  2024-03-04  10.45  10.50  10.32  10.33  165592954.0  1.719563e+09     11.54        9.44
                  2024-03-05  10.30  10.47  10.26  10.43  181731907.0  1.889144e+09     11.36        9.30
                  2024-03-06  10.40  10.45  10.33  10.33  134564016.0  1.396940e+09     11.47        9.39

The result is indexed by ``(order_book_id, datetime)``.

Columns
=======

.. list-table::
    :header-rows: 1
    :widths: 20 80

    *   - Column
        - Meaning
    *   - ``open`` / ``high`` / ``low`` / ``close``
        - Open, high, low and close
    *   - ``volume``
        - Volume, in shares
    *   - ``turnover``
        - Turnover, in currency
    *   - ``limit_up`` / ``limit_down``
        - Daily price limits (A-shares only; ``NaN`` for US equities)

Omit ``fields`` for everything, or name the columns you want:

.. code-block:: python

    >>> get_price(["000001.XSHE"], "2024-03-01", "2024-03-06", fields=["close", "volume"])

Adjustment: the section that decides whether your numbers are right
===================================================================

After a dividend or a bonus issue, the price **gaps down**. That is not a decline;
it is less equity per share. Computing returns from unadjusted prices turns every
such gap into a fake loss.

Adjustment rescales historical prices onto one basis so that returns are
continuous.

Three settings
--------------

.. list-table::
    :header-rows: 1
    :widths: 14 22 64

    *   - Value
        - Name
        - When to use it
    *   - ``"pre"``
        - Forward-adjusted (**default**)
        - Returns, continuous price series, factor research. The price on the
          last day of the query (``end_date``) is the basis; earlier prices are rescaled.
    *   - ``"none"``
        - Unadjusted
        - The price as it **actually traded**: reconstructing the tape, checking
          price limits, computing period-accurate costs.
    *   - ``"post"``
        - Back-adjusted
        - The earliest price is the basis, compounding forward; prices do not depend on
          ``end_date``. Useful for
          long-horizon equity curves.

How big is the difference
-------------------------

Same stock, same day; only ``end_date`` differs:

.. code-block:: python

    >>> get_price("000001.XSHE", "2024-03-01", "2024-03-06")["close"].iloc[0]     # no ex-date in the range
    10.49
    >>> get_price("000001.XSHE", "2024-03-01", "2026-12-25")["close"].iloc[0]     # six ex-dates follow
    8.623859
    >>> get_price("000001.XSHE", "2024-03-01", "2026-12-25",
    ...           adjust_type="none")["close"].iloc[0]                            # the traded price
    10.49

.. important::

    **Do not join or compare forward-adjusted prices from queries with different
    ``end_date`` values**: their basis dates differ. To join them, pass the same
    ``adjust_orig`` (basis date) to every query, or use ``adjust_type="post"``.

.. danger::

    The default for ``adjust_type`` changed from ``"none"`` to ``"pre"`` in
    **0.0.2**.

    That is a **silent numerical change**: after upgrading, the same code does not
    fail, but prices switch from unadjusted to forward-adjusted. Code that relies
    on the old behaviour should state ``adjust_type="none"`` explicitly.

Volume is adjusted; turnover is not
-----------------------------------

This is the part people miss. Forward adjustment scales prices **down**, so the
share count for the same trade must scale **up** — otherwise ``price × volume``
would no longer equal the money that actually changed hands.

Verified over a range that crosses an ex-date:

.. code-block:: python

    >>> pre  = get_price(["000001.XSHE"], "2024-03-01", "2024-07-31")
    >>> none = get_price(["000001.XSHE"], "2024-03-01", "2024-07-31", adjust_type="none")

    >>> (pre["close"] * pre["volume"] - none["close"] * none["volume"]).abs().max()
    4.76837158203125e-07          # price x volume is conserved (floating-point noise)

    >>> (pre["turnover"] == none["turnover"]).all()
    True                          # turnover is already money; it is not adjusted

Therefore:

* for **traded value**, use ``turnover`` directly, not ``close * volume``;
* when comparing ``volume`` **across dates**, remember it has been rescaled.

Back-adjustment and early corporate actions
-------------------------------------------

Back-adjustment compounds factors from the earliest corporate action. A few stocks
have early actions that cannot be priced (``000001.XSHE`` in 1991, for example);
these are left out. The **level** of the back-adjusted price then does not measure
growth since the first listing day, but **returns** after those events are unaffected.

:func:`~libfinance.get_ex_factor` is stricter for such stocks: a range containing
these events raises; otherwise ``ex_cum_factor`` is ``NaN`` and the per-event
``ex_factor`` is still given.

Suspensions
===========

Suspended days carry zero volume in the raw data. ``skip_suspended=True`` drops
them:

.. code-block:: python

    >>> get_price(ids, start, end, skip_suspended=True)

The default is ``False``, i.e. suspended days are kept. Keeping them is more
convenient for panel alignment (every name shares one date axis); when computing
turnover ratios, remember to exclude zero-volume days.

Indexes
=======

Index prices come from the same function: pass the index code, alone or mixed with
stocks. Indexes are not adjusted:

.. code-block:: python

    >>> get_price("000300.XSHG", "2024-03-01", "2024-03-05", fields=["close", "volume"])
                                  close        volume
    order_book_id datetime
    000300.XSHG   2024-03-01  3537.8038  1.627096e+10
                  2024-03-04  3540.8686  1.632446e+10
                  2024-03-05  3565.5143  1.664224e+10

For constituents and weights see :doc:`universe`.

Known limits
============

.. warning::

    **Daily bars only.** ``frequency`` currently accepts ``"1d"`` alone. Anything
    else is rejected outright — never silently downgraded:

    .. code-block:: python

        >>> get_price(["000001.XSHE"], "2024-03-01", "2024-03-29", frequency="5d")
        ArgumentError: frequency='5d' is not published; only ['1d']

.. note::

    ``include_now`` has **no effect** on daily data; it is retained only for
    signature compatibility.

US equities
===========

Same function, just the ``.US`` suffix — no extra argument:

.. code-block:: python

    >>> get_price(["AAPL.US"], "2026-03-02", "2026-03-06")[["close", "volume"]]

US equities have no price limits, so ``limit_up``, ``limit_down`` and ``turnover``
come back as ``NaN``. See :doc:`../howto/us_market` for the full list of
differences.

Next
====

Now that you can fetch prices, you need to know **how recent they are** — see
:doc:`freshness`.
