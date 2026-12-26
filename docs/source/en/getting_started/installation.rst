============
Installation
============

The data lives on a server; the client only sends requests and decodes answers, so installing is
light. This page installs the Python client; its dependencies -- ``pandas``, ``numpy``, ``pyarrow``,
``lz4``, ``msgpack`` -- come with pip.

.. tip::

    **Using C++?** The C++ client matches the Python functions one for one, is added to a project
    with CMake ``FetchContent`` and needs Apache Arrow C++. Installing, building and examples:
    `the C++ client guide <https://github.com/StateOfTheArt-quant/libfinance/blob/main/cpp/readme_en.md>`_.

.. tip::

    **Using TypeScript / JavaScript?** ``npm install @stateoftheart-quant/libfinance``. The functions match the
    Python ones one for one, over HTTPS, with no runtime dependencies, in browsers and Node (>= 18). See
    `the TypeScript client guide <https://github.com/StateOfTheArt-quant/libfinance/blob/main/ts/README.md>`_
    and :doc:`../reference/http_api`.

With pip
========

.. code-block:: bash

    $ pip install libfinance

From source
===========

To track unreleased changes, or to modify the code:

.. code-block:: bash

    $ git clone https://github.com/StateOfTheArt-quant/libfinance
    $ cd libfinance
    $ pip install -e python

Check the install
=================

First confirm the package **imports**. This step needs no server:

.. code-block:: python

    >>> import libfinance
    >>> libfinance.__version__        # the repository's version, shared by the C++ and Python clients

A ``ModuleNotFoundError`` here means a dependency is missing; run the install again.

Connection and quota
====================

There is nothing to sign up for or configure: the first call connects to libfinance's
public service.

Each IP has 250 MB of traffic per day, counted on the compressed size of the answers and
reset at 00:00 Beijing time; Python, C++ and TypeScript share it. Beyond it, calls raise
``RpcError(code=1401)``. Requesting only the columns you need with ``fields`` and keeping
fetched data locally saves most of it.

Next: :doc:`quickstart`.
