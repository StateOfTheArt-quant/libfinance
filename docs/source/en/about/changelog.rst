=========
Changelog
=========

Only changes that alter the behaviour of **existing code** are listed.

0.1.15 (2026-12-26)
===================

- Python: **first calls made by several threads at once open one connection.** A later thread used to see the client
  before it was connected and connected it again; now the others wait for the first thread and share its client.

0.1.14 (2026-12-15)
===================

- TypeScript: **tables have the Python and C++ clients' shape.** The generated functions present answers by the
  contract's ``present`` rules: ``get_price``'s ``session_date`` column is renamed ``datetime``; Python's index
  columns (``order_book_id, datetime``, ``order_book_id, date``, ``order_book_id, quarter``) come first;
  ``list_factor_libraries`` returns a ``{columns, rows}`` table instead of a list of records. Code reading
  ``session_date`` should read ``datetime``. ``client.call()`` and the bytes of ``{format: "arrow"}`` are unchanged:
  the server's table.

0.1.12 (2026-11-17)
===================

- C++: **a table no longer reads the freed answer.** A table read from an Arrow answer kept pointing into the bytes of
  the answer when a column had one chunk (the usual case), and read them after they were freed: values could be
  wrong, or the program could crash, depending on whether that memory had been reused. Every C++ function returning
  a table is affected; the table now owns its data.
- C++: **a large ``get_price`` runs on several connections,** as in Python since 0.1.11: a query estimated above
  10 000 rows is split by code into up to ``LIBFINANCE_PARALLEL`` (default 8) parts that run in parallel on the
  client's connection pool and are merged; the result is identical to one query.

0.1.11 (2026-11-17)
===================

- **A large ``get_price`` runs on several connections.** A query estimated above 10 000 rows is split by code into
  parts that run on up to ``LIBFINANCE_PARALLEL`` (default 8) connections carrying the same login, and the parts are
  merged; the result is identical to one query. ``LIBFINANCE_PARALLEL=1`` keeps every call on one connection. Python.
- **A long answer no longer loses its connection.** While an answer is arriving both clients send a PONG every 10 s;
  on a slow link the server used to close the connection under a large answer ("Server closed connection.") and the
  query was retried from scratch. Python and C++; works with the existing server.

0.1.10 (2026-11-16)
===================

- **The ``decimal`` parameter added in 0.1.9 is removed.** ``get_dividends`` / ``get_splits`` / ``get_allotments`` /
  ``get_spinoffs`` have their 0.1.8 signatures again; amount and ratio columns are always ``float64``. Code passing
  ``decimal=`` must drop it.

0.1.9 (2026-11-16)
==================

- **Corporate-action amounts and ratios are ``float64`` by default.** The ``cash_per_share``, ``ratio_from``,
  ``subscription_price``, ... columns of ``get_dividends`` / ``get_splits`` / ``get_allotments`` / ``get_spinoffs``
  used to be ``object`` columns of ``decimal.Decimal`` in Python (multiplying them by a ``get_price`` price raised
  ``TypeError``, nothing vectorised) and Arrow decimal columns in C++. Both clients now hand out ``float64``. The new
  ``decimal=True`` keeps the previous type (exact, for checking against an announcement to the cent). The server
  and the wire are unchanged.

0.1.8 (2026-11-14)
==================

- **Only a call that got no answer from the server is retried.** Python used to treat a refusal by the server (unknown
  field, outside coverage, bad argument) as a network error: it was sent 3 times with 1.2 s of sleeps. It is now raised
  at once as ``RpcError``. In C++ a timeout is no longer retried (the server is still executing that request).
- **After fork() a child uses a connection of its own.** It used to share the parent's: either process could read the
  other's answers, so a call could wait until its timeout or be handed the answer to the other's query. Python and C++.
- C++: calls on one ``RpcClient`` from several threads run in parallel (a pool of up to 8 connections by default); they
  used to queue. The constructor takes ``timeout_seconds`` and ``max_connections``, both defaulted:
  source compatible, callers must be rebuilt. Connecting is bounded at 5 s (it was 300 s).
- C++: ``LIBFINANCE_PORT`` that is not a number in 1..65535 throws ``std::invalid_argument`` (``abc`` used to mean port 0).
- Python: results cached by data version (``all_instruments``, ``get_price_coverage``) are handed out as copies; the
  cached object itself used to be returned, so a caller's in-place change altered every later answer. Concurrent first
  calls ask the server once.
- Trading calendar: ``n`` of ``get_previous_trading_date`` / ``get_next_trading_date`` / ``get_n_trading_dates_until``
  must be a positive integer (``n=0`` answered the day itself, a negative one indexed from the other end of the
  calendar); a reversed range or a ``None`` date is an error (``count_trading_dates`` answered a negative count,
  ``get_trading_dates`` an empty range). ``ValueError`` in Python, ``std::invalid_argument`` in C++.
- ``get_price``: an empty ``fields`` list is an error (omit it for all fields); a code with no row at all that is not a
  known instrument is warned about; the tier-limit and coverage warnings are now given after the query, when the answer
  is incomplete or refused, so a normal call spends no round trip on them.
- ``get_instrument_industry`` / ``get_instrument_indices`` / ``get_instrument_themes``: no code or an empty list is an
  error (it answered an empty table).
- Python: ``as_of`` of ``get_pit_financials_ex`` takes a ``date`` / ``Timestamp`` (it raised ``TypeError``); a quarter
  must look like ``2026q1``, so ``2023q5`` is refused before the request.
- Python: a missing attribute of ``RpcClient`` whose name starts with an underscore is an ``AttributeError`` (any name
  used to become a remote call); an answer that cannot be decoded gives ``RpcError`` the reason.

0.1.7 (2026-11-11)
==================

- Python: ``get_price`` checks its ``end_date`` against the price coverage, and warns, only when ``end_date`` is within
  the last 10 days; an older one cannot be past the coverage, so no round trip is spent on the check. A request past
  the coverage is still refused by the server with the reason.
- Python: reference data cached by data version (the trading calendar, price coverage, ...) confirms the server's data
  version in the background instead of making the call wait one more round trip; after a data switch the next call at
  the latest uses the new version.

0.1.4 (2026-10-26)
==================

- C++: ``get_price`` works with Apache Arrow 21 and later, where the compute kernels moved to
  ``libarrow_compute``: libfinance links it and registers the kernels. Before, it failed with
  ``No function registered with name: sort_indices``. Arrow 20 and earlier are unchanged.

0.1.3 (2026-10-10)
==================

.. danger::

    **Results no longer carry the server's internal identities:** a security is named by ``order_book_id``
    only (contract 3.0.0, libfinanceserver v0.1.10 or later).

    - ``get_price``, ``all_instruments``, ``get_ex_factor`` and ``get_index_weights`` drop the ``permanent_id`` column.
    - ``get_dividends`` / ``get_splits`` / ``get_allotments`` / ``get_spinoffs`` drop ``permanent_id``, ``event_id`` and
      ``confirmed_by_revision``; ``get_spinoffs`` also drops ``child_permanent_id`` (``child_symbol`` still names the child).
    - The ``Instrument`` from ``instruments`` no longer has ``permanent_id``, ``listing_id`` or ``identity_quality``;
      C++ removes ``Instrument::permanent_id()``.
    - Code that joined or deduplicated on these columns uses ``order_book_id``; ``as_of`` resolves historical identity.

.. danger::

    **Live quotes name a security by order_book_id only:** the quote gateway protocol is now v4,
    incompatible with older gateways (dynamics protocol v4).

    - ``Quote`` and the trade / order / tick / depth records, subscription receipts (``SubRsp``) and gap
      notices (``SequenceGap``) carry one identity field, ``order_book_id``; ``instrument_id``,
      ``exchange_id`` and ``instrument_type`` are gone. ``get_last_quotes`` snapshots likewise.
    - In C++, ``order_book_id`` is a field instead of the method ``order_book_id()``.
    - For the kind of security, look up ``type`` with :func:`~libfinance.instruments`.

0.1.2 (2026-10-10)
==================

No change to existing behaviour. Adds the daily factor functions ``get_factor_exposure``, ``list_factor_libraries``
and ``list_factors`` (qlib, alpha158, Barra CNE5 / CNE6); they need libfinanceserver v0.1.9 or later.

0.1.1 (2026-10-05)
==================

The first 0.1 release on PyPI (0.1.0 was tagged, never published). Changes since 0.0.6 on PyPI:

.. danger::

    **Live subscription takes the unified order_book_id:** ``QuoteApi.subscribe(instruments, exchange_id, source="")``
    → ``subscribe(order_book_ids, *, source="")`` (``unsubscribe`` likewise).

    - ``api.subscribe(["600519"], "XSHG")`` → ``api.subscribe(["600519.XSHG"])``; exchanges may be mixed.
    - ``source`` is keyword-only: the old call's second positional argument raises ``TypeError`` instead of being
      taken silently as a source name.
    - A code without a suffix, or with one the gateway does not serve, raises ``ValueError`` before any request.
    - Subscription receipts, trade / order / tick / depth records and gap notices carry ``order_book_id``.
    - The C++ client gains the same ``libfinance::QuoteApi`` / ``QuoteSpi`` (``libfinance/quote_api.hpp``).

.. danger::

    **The industry functions follow the new industry data families:** ``get_industry`` and
    ``get_industry_mapping`` are removed.

    - An industry is named by an ``order_book_id`` (``801780.SW``, ``10.GICS``); ``source`` is the
      classification (``SW``, ``GICS``, ...).
    - ``get_industry(industry, source, date, market)`` → ``get_industry_constituents(order_book_id, as_of=None)``.
    - ``get_instrument_industry(order_book_ids, date, source="sw", level=1)`` →
      ``get_instrument_industry(order_book_ids, source=None, level=None, as_of=None)``: omitting ``source`` /
      ``level`` means all of them; the result is a long table ``order_book_id, related_order_book_id, source,
      market, level`` instead of the ``first_industry_code`` wide table.
    - New ``get_industry_weights(order_book_id, as_of=None)``, each row with its ``methodology``.
    - Listing industry nodes (formerly ``get_industry_mapping``) comes with the cross-type
      ``all_instruments(type=...)``.

.. danger::

    **Live subscription (``libfinance.subscribe``) now speaks gateway protocol v3 and
    is incompatible with older gateways.**

    - ``QuoteApi.login(user_id, password)`` is gone: **no login is needed**. ``connect()``
      fetches a market data ticket from the service (a basic per-IP allowance without
      login) and renews it before expiry; ``login(token)`` is only for supplying your own ticket.
    - Without an address, ``connect()`` uses the gateway address returned with the ticket;
      ``connect("host:port,host:port")`` still works.
    - Quote callbacks take a second argument: ``on_depth_market_data(quote, envelope)``,
      where ``envelope`` is the gateway's sequencing envelope (sequence numbers and
      timestamps). The old one-argument form raises ``TypeError``.
    - ``LoginRsp`` drops ``user_level`` and echoes the allowance instead
      (``max_subscriptions``, ``sub_all``, ``expires_at_ms``, …).
    - Whole-market subscription now depends on the allowance including it, not on an
      unlimited quota (otherwise ``error_id=8``).
    - New: re-sending missed records by sequence number after a reconnect,
      ``on_sequence_gap``, ``on_stream_status``, ``on_rsp_reauth``, ``on_session_closed``,
      and callbacks for trades, orders, tick and depth data.

0.0.6
=====

.. danger::

    **The ``adjust_type`` default on ``get_price`` changed from ``"none"`` to
    ``"pre"``, and ``skip_suspended`` from ``True`` to ``False``.**

    This is a **silent numerical change**: nothing fails, but without an explicit
    ``adjust_type`` your prices switch from unadjusted to forward-adjusted. Code
    relying on the old behaviour should state ``adjust_type="none"``.

    The reason: the client and server defaults used to be opposites — the same
    semantic call returned different numbers depending on which path it took, and
    nothing in the docs revealed the inconsistency.

Other changes:

.. list-table::
    :header-rows: 1
    :widths: 32 68

    *   - Change
        - Notes
    *   - :func:`~libfinance.get_price_coverage` takes ``market``
        - Once the server bound both CN and US, omitting ``market`` raised
          ``AmbiguousMarketError``. It now defaults to ``"cn"`` and supports
          ``"us"``
    *   - ``frequency`` validation in :func:`~libfinance.get_price`
        - Unsupported frequencies used to **return** an exception object instead of
          raising it, so callers hit an unrelated error later. It now raises
          ``ValueError`` properly
    *   - :func:`~libfinance.get_index_weights` argument renamed
        - ``index_id`` → ``index_code``
    *   - ``get_concept_weights`` (since removed) argument renamed
        - ``date`` → ``as_of``. The old name still works but emits a
          ``DeprecationWarning`` — the server separates "knowledge cutoff"
          (``as_of``) from "data date" (``date``), and they mean different things;
          see :doc:`../data/point_in_time`
    *   - Default ``source`` for :func:`~libfinance.get_instrument_industry`
        - Changed from ``"010303"`` to ``"sw"``. The server never accepted the
          former, so calling this function with defaults always failed
    *   - Out-of-range calendar queries
        - Raise ``CalendarCoverageError`` instead of silently returning a shortened
          result; stepping N sessions past the edge raises rather than returning
          the endpoint

0.0.2
=====

See the ``adjust_type`` note under 0.0.6 — that change took effect in 0.0.2.
