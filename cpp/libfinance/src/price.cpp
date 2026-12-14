// Python: libfinance/api/get_price.py.
#include "libfinance/price.hpp"

#include <algorithm>
#include <cerrno>
#include <cstdlib>
#include <exception>
#include <future>

#include <arrow/api.h>
#include <arrow/compute/api.h>
#include <arrow/util/config.h>
#if ARROW_VERSION_MAJOR >= 21
#include <arrow/compute/initialize.h>
#endif

#include "internal.hpp"

namespace libfinance {

namespace {

bool contains(const std::vector<std::string>& values, const std::string& value) {
  return std::find(values.begin(), values.end(), value) != values.end();
}

void check(const arrow::Status& status) {
  if (!status.ok()) throw std::invalid_argument("libfinance: " + status.ToString());
}

//: The fields asked for, or null for all of them; the server checks them.
Json fields_argument(const Codes& fields) { return detail::list_or_null(fields, "fields"); }

// ---------------------------------------------------------------- the answer

//: `_to_panel`: daybar's flat table (order_book_id, session_date, fields...) with
//: order_book_id and datetime (session_date) first, sorted by both. A shape it does not know is
//: returned as it came.
Table to_panel(const Table& bars) {
  if (!bars || !bars->GetColumnByName("order_book_id") || !bars->GetColumnByName("session_date")) return bars;
#if ARROW_VERSION_MAJOR >= 21
  // Arrow 21+: the compute kernels live in libarrow_compute and are registered on first use;
  // without this Cast / SortIndices fail with "No function registered with name".
  static const arrow::Status compute = arrow::compute::Initialize();
  check(compute);
#endif
  Table table = detail::column_first(bars, "order_book_id");

  // datetime: session_date as a timestamp (pandas' datetime64), right after order_book_id
  const int date_index = table->schema()->GetFieldIndex("session_date");
  auto moment = arrow::compute::Cast(table->column(date_index), arrow::timestamp(arrow::TimeUnit::MILLI));
  check(moment.status());
  auto without = table->RemoveColumn(date_index);
  check(without.status());
  auto with = (*without)->AddColumn(1, arrow::field("datetime", arrow::timestamp(arrow::TimeUnit::MILLI)),
                                    moment->chunked_array());
  check(with.status());
  table = *with;

  const arrow::compute::SortOptions order(
      {arrow::compute::SortKey("order_book_id"), arrow::compute::SortKey("datetime")});
  auto indices = arrow::compute::SortIndices(arrow::Datum(table), order);
  check(indices.status());
  auto sorted = arrow::compute::Take(table, *indices);
  check(sorted.status());
  return sorted->table();
}

// ---------------------------------------------------------------- a large query, split (PERF-03)

//: 一个连接上一份答复的目标行数，与 Python 的 _ROWS_PER_PART 相同。跨境链路上每个 TCP 连接前 1–2 MB 很快、
//: 之后降到 50–80 KB/s（2026-11-17 实测）；日线压缩后约 45 B/行，1 万行约 0.45 MB，落在快的那一段里。
constexpr int64_t kRowsPerPart = 10000;

//: 一次查询最多切成几份：LIBFINANCE_PARALLEL（默认 8，与 Python 的 client.PARALLEL_CONNECTIONS 相同）。
//: 各份经 RpcClient 的连接池并行，池小于份数时多出的排队等连接。
int64_t parallel_parts() {
  const char* text = std::getenv("LIBFINANCE_PARALLEL");
  if (text == nullptr || *text == '\0') return 8;
  char* end = nullptr;
  errno = 0;
  const long value = std::strtol(text, &end, 10);
  if (errno != 0 || end == text || *end != '\0') return 8;
  return std::clamp<long>(value, 1, 1024);
}

//: 区间内的工作日数（pandas 的 bdate_range），至少 1。
int64_t weekdays(const std::string& start, const std::string& end) {
  const int32_t first = DateLike(start).date().days_since_epoch(), last = DateLike(end).date().days_since_epoch();
  int64_t count = 0;
  for (int32_t day = first; day <= last; ++day)
    if (((day % 7 + 7) % 7 + 3) % 7 < 5) ++count;  // 1970-01-01 is a Thursday; Monday is 0
  return std::max<int64_t>(1, count);
}

//: `_parts`：按估计行数（代码数 × 工作日）把代码切成几份；小查询不切。
std::vector<std::vector<std::string>> split_codes(const std::vector<std::string>& ids, const std::string& start,
                                                  const std::string& end) {
  const int64_t n = static_cast<int64_t>(ids.size());
  if (n <= 1) return {ids};
  const int64_t wanted = (n * weekdays(start, end) + kRowsPerPart - 1) / kRowsPerPart;
  const int64_t count = std::max<int64_t>(1, std::min({parallel_parts(), wanted, n}));
  const int64_t size = (n + count - 1) / count;
  std::vector<std::vector<std::string>> parts;
  for (int64_t first = 0; first < n; first += size)
    parts.emplace_back(ids.begin() + first, ids.begin() + std::min(n, first + size));
  return parts;
}

//: `_fetch`：每份一个请求、并行，等全部结束；有拒绝时抛出按顺序的第一个。合并后经 to_panel 排序，
//: 与一次查询相同；某份不是表或各份的列对不上时，按一次查询的结果给。
Table fetch_bars(const std::vector<std::string>& ids, const Json& args, const std::string& start,
                 const std::string& end) {
  const auto query = [&args](const std::vector<std::string>& codes) {
    Json part = args;
    part["order_book_ids"] = codes;
    return detail::call_table("get_price", part);
  };
  const auto parts = split_codes(ids, start, end);
  if (parts.size() == 1) return query(ids);
  std::vector<std::future<Table>> pending;
  for (const auto& codes : parts) pending.push_back(std::async(std::launch::async, query, std::cref(codes)));
  std::vector<Table> tables;
  std::exception_ptr first_error;
  for (auto& part : pending) {
    try {
      tables.push_back(part.get());
    } catch (...) {
      if (!first_error) first_error = std::current_exception();
    }
  }
  if (first_error) std::rethrow_exception(first_error);
  for (const auto& table : tables)
    if (!table) return query(ids);
  arrow::ConcatenateTablesOptions options;
  options.unify_schemas = true;
  auto merged = arrow::ConcatenateTables(tables, options);
  if (!merged.ok()) return query(ids);
  return *merged;
}

}  // namespace

Table get_price(const Codes& order_book_ids, const DateLike& start_date, const DateLike& end_date,
                const std::string& frequency, const Codes& fields, bool skip_suspended, bool include_now,
                const std::string& adjust_type, const std::optional<DateLike>& adjust_orig) {
  std::vector<std::string> ids;
  for (const auto& code : detail::order_book_ids(order_book_ids))
    if (!contains(ids, code)) ids.push_back(code);
  const std::string start = start_date.iso(), end = end_date.iso();
  // the checks, the order of the rows and the notices (unknown codes, beyond coverage, a tier's limit) are
  // the server's; a large query is split over several connections
  const Json args = {{"order_book_ids", ids},
                     {"start_date", start},
                     {"end_date", end},
                     {"frequency", frequency},
                     {"fields", fields_argument(fields)},
                     {"skip_suspended", skip_suspended},
                     {"include_now", include_now},
                     {"adjust_type", adjust_type},
                     {"adjust_orig", detail::iso_or_null(adjust_orig)}};
  if (ids.empty() || start > end) return to_panel(detail::call_table("get_price", args));
  return to_panel(fetch_bars(ids, args, start, end));
}

Json get_price_coverage(const std::string& market) {
  static detail::VersionedCache<Json> cache;
  return cache.get(market, [&] { return detail::call("get_price_coverage", {{"market", market}}); });
}

}  // namespace libfinance
