============
Contributing
============

The repository is on
`GitHub <https://github.com/StateOfTheArt-quant/libfinance>`_.

Reporting problems
==================

When opening an issue, include the block at the end of
:doc:`../howto/troubleshooting` (version, coverage ranges, full call and full
error). It saves a round trip.

Local development
=================

.. code-block:: bash

    $ git clone https://github.com/StateOfTheArt-quant/libfinance
    $ cd libfinance
    $ pip install -e python
    $ pytest python/test/

Some tests need a running server, named through environment variables. Without one
they skip automatically:

.. code-block:: bash

    $ LIBFINANCE_TEST_HOST=127.0.0.1 LIBFINANCE_TEST_PORT=8080 pytest python/test/

Version
=======

The repository has one version: ``VERSION`` at its root. The C++ client (``cpp/CMakeLists.txt``'s ``project``
version, ``LIBFINANCE_VERSION``, the cmake package version) and the Python client (``python/VERSION`` links to it;
``libfinance.__version__``) both read it, so a version change edits that one file. The TypeScript client
(``ts/package.json``, npm package ``@stateoftheart-quant/libfinance``) carries the same version (CI's ``npm run check-version``);
sync it with ``npm version <VERSION> --no-git-tag-version``. The command line tool
(``cli/package.json``, npm package ``@stateoftheart-quant/libfinance-cli``) does the same. To release, publish a GitHub Release tagged
``v<VERSION>``: it publishes PyPI and npm together, and refuses a tag that does not match ``VERSION``.

Command line tool
=================

The commands, options and output format of ``cli/`` are an interface that agents and scripts rely on. **Open an issue
before adding a command line option or an environment variable.** ``cli/test/interface.json`` records the interface and
a test fails when it changes; for an intended change run ``UPDATE_INTERFACE=1 npm test``.

Contract version
================

The ``version`` in ``contract/contract.json`` versions the **interface** (function names, parameters and their order,
types, defaults, return encodings). It is a separate line from the release ``VERSION`` above and the two are not
compared: bug fixes, speedups and docs ship new releases while the contract stays where it is; each release ships
exactly one contract, and one contract can ship in many releases.

The contract starts at 0.1.0 and, during 0.x, grows as follows (from 1.0.0 on, ordinary semver: breaking raises the
major number, compatible additions the minor one):

- **Breaking** (a function or parameter removed; a parameter renamed, reordered, retyped or given another default;
  a required parameter added; a return encoding changed): 0.y.z → 0.(y+1).0
- **Compatible** (a function added; an optional parameter appended; descriptions edited): 0.y.z → 0.y.(z+1)
- **Interface unchanged**: no change

When a PR changes the contract, CI's ``contract/check_version.py`` compares it with the target branch and fails if the
version did not grow as above. The old 3.x numbering is retired: 0.1.0 is the same interface as 3.4.0.

Building the docs
=================

The docs are two independent source trees, built separately:

.. code-block:: bash

    $ cd docs
    $ pip install -r requirements.txt
    $ python -m sphinx -b html source/zh build/html/zh
    $ python -m sphinx -b html source/en build/html/en

Chinese reStructuredText has two typesetting traps: docutils does not recognise
inline markup boundaries next to full-width punctuation, and title underlines are
measured in **display width** (CJK characters count as two columns). After editing
the Chinese tree, run:

.. code-block:: bash

    $ python _shared/fix_cjk_markup.py source/zh

It repairs both, and is safe to run repeatedly.

After changing an interface
===========================

``test/test_docs_contract.py`` checks that every public function has an entry in
both documentation trees, and that the hand-written signatures in the English tree
match the code. Adding a function makes it fail until the docs catch up.
