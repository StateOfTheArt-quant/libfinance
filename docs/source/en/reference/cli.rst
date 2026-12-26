============
Command line
============

The ``libfinance`` command lets AI agents and scripts query data without writing code: finding a security's code, looking
up a function and fetching data are one command each, and the result is JSON or a file. Its messages are in Chinese.

It needs Node 18.3 or later. To install it from the repository:

..  code-block:: bash

    $ git clone https://github.com/StateOfTheArt-quant/libfinance
    $ cd libfinance/cli && npm ci && npm pack
    $ npm install -g ./stateoftheart-quant-libfinance-cli-*.tgz

For Claude Code, allow ``Bash(libfinance *)`` in the project's ``.claude/settings.json`` (this also allows writing files
with ``--out`` and overwriting them with ``--force``), then add the instructions with ``libfinance guide >> CLAUDE.md``.

Commands
========

..  code-block:: bash

    $ libfinance search apple --market us   # name -> code
    $ libfinance list                       # the functions
    $ libfinance describe get_price         # parameters, defaults, columns, an example
    $ libfinance call get_price '{"order_book_ids":["AAPL.US"],"start_date":"2026-08-17","end_date":"2026-08-21"}'
    $ libfinance coverage                   # how far prices and the trading calendar reach
    $ libfinance guide                      # instructions for agents

Functions, parameters and returned columns are those of the Python client; the arguments are one JSON object.
``libfinance <command> --help`` lists a command's options.

Reading the result
==================

- On success stdout is one JSON value. On failure the exit code is not zero, stdout is empty and stderr is one line of
  JSON, whose ``hint`` suggests what to do next.
- ``warnings`` lists what affects a conclusion, such as a narrowed range, an empty result or an omitted ``as_of``.
- ``"type": "preview"`` means the result is large and only its first and last rows are shown; the complete data is in
  the file named by ``saved_to``.
- ``--out file.csv`` or ``--out file.arrow`` saves the complete result to a file; ``--full`` writes the complete JSON to
  stdout. The ``.arrow`` file is an Arrow IPC **stream** (``pyarrow.ipc.open_stream``, ``polars.read_ipc_stream``) with
  the server's own column names, e.g. ``session_date`` where JSON and CSV have ``datetime``.

Exit codes: 1 internal error, 2 change the request, 3 not permitted, 4 today's quota is used up, 5 try again later.
