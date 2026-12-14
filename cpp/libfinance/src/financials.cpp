// Python: libfinance/api/financials.py.
#include "libfinance/financials.hpp"

#include "internal.hpp"

namespace libfinance {

Table get_pit_financials_ex(const Codes& order_book_ids, const Codes& fields, const std::string& start_quarter,
                            const std::string& end_quarter, const std::optional<DateLike>& as_of,
                            const std::string& statements) {
  const Json ids = detail::order_book_ids(order_book_ids);
  const Json names = detail::list_of(fields, "fields");
  return detail::call_table("get_pit_financials_ex", {{"order_book_ids", ids},
                                                      {"fields", names},
                                                      {"start_quarter", start_quarter},
                                                      {"end_quarter", end_quarter},
                                                      {"as_of", detail::iso_or_null(as_of)},
                                                      {"statements", statements}});
}

Table get_financial_metrics(const Codes& order_book_ids, const Codes& fields,
                            const std::optional<DateLike>& start_date, const std::optional<DateLike>& end_date) {
  const Json ids = detail::order_book_ids(order_book_ids);
  const Json names = detail::list_of(fields, "fields");
  return detail::call_table("get_financial_metrics", {{"order_book_ids", ids},
                                                      {"fields", names},
                                                      {"start_date", detail::iso_or_null(start_date)},
                                                      {"end_date", detail::iso_or_null(end_date)}});
}

}  // namespace libfinance
