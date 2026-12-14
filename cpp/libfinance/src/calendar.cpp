// Python: libfinance/api/calendar.py. Every function is the server's function of the same name: the
// slicing, the n-th session before / after and the coverage refusals are the server's, the same answer
// for every client and for HTTP. Here the answer only becomes C++ types.
#include "libfinance/calendar.hpp"

#include "internal.hpp"

namespace libfinance {

namespace {

Date day_of(const Json& value) { return DateLike(value.get<std::string>().substr(0, 10)).date(); }

//: A datetime_index answer (a JSON text of ISO timestamps, or the list itself) as days.
std::vector<Date> days_of(Json answer) {
  if (answer.is_string()) answer = Json::parse(answer.get<std::string>());
  std::vector<Date> out;
  for (const Json& value : answer) out.push_back(day_of(value));
  return out;
}

}  // namespace

std::vector<Date> get_all_trading_dates(const std::string& market) {
  static detail::VersionedCache<std::vector<Date>> cache;
  return cache.get(market, [&] { return days_of(detail::call("get_all_trading_dates", {{"market", market}})); });
}

CalendarCoverage get_calendar_coverage(const std::string& market) {
  static detail::VersionedCache<CalendarCoverage> cache;
  return cache.get(market, [&] {
    const Json window = detail::call("get_calendar_coverage", {{"market", market}});
    CalendarCoverage out{day_of(window.at("history_start")), day_of(window.at("confirmed_through")), {}};
    for (const Json& exchange : window.value("exchanges", Json::array()))
      if (exchange.is_string()) out.exchanges.push_back(exchange.get<std::string>());
    return out;
  });
}

std::vector<Date> get_trading_dates(const DateLike& start_date, const DateLike& end_date, const std::string& market) {
  return days_of(detail::call("get_trading_dates",
                              {{"start_date", start_date.iso()}, {"end_date", end_date.iso()}, {"market", market}}));
}

Date get_previous_trading_date(const DateLike& date, int n, const std::string& market) {
  return day_of(detail::call("get_previous_trading_date", {{"date", date.iso()}, {"n", n}, {"market", market}}));
}

Date get_next_trading_date(const DateLike& date, int n, const std::string& market) {
  return day_of(detail::call("get_next_trading_date", {{"date", date.iso()}, {"n", n}, {"market", market}}));
}

bool is_trading_date(const DateLike& date, const std::string& market) {
  return detail::call("is_trading_date", {{"date", date.iso()}, {"market", market}}).get<bool>();
}

std::vector<Date> get_n_trading_dates_until(const DateLike& date, int n, const std::string& market) {
  return days_of(detail::call("get_n_trading_dates_until", {{"date", date.iso()}, {"n", n}, {"market", market}}));
}

int count_trading_dates(const DateLike& start_date, const DateLike& end_date, const std::string& market) {
  return detail::call("count_trading_dates",
                      {{"start_date", start_date.iso()}, {"end_date", end_date.iso()}, {"market", market}})
      .get<int>();
}

}  // namespace libfinance
