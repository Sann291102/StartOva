// The structure rules of services/api/src/workstation/structure-engine.ts, run
// over the past: for every closed 5-minute candle of a stock, what the live scan
// would have read at that moment.
//
// This is a copy of the rules, so it is never the authority. The TypeScript
// engine is, and engine.spec.ts holds the two together answer for answer. When a
// rule changes there, change it here or the test fails.
//
// Offline only. Nothing in the running product loads this file.
//
// Input (little-endian): int32 stocks, then per stock int32 n and n candles of
// six doubles (open time in ms, open, high, low, close, volume), oldest first,
// already cleaned by `closedCandles`.
// Output: for every candle, in the same order, one Read (see below).

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <thread>
#include <vector>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

namespace {

constexpr double kDayMs = 86400000.0;
constexpr double kIstOffsetMs = 330.0 * 60000.0;
/** STRUCTURE_DAYS of structure-scan.service.ts: IST calendar days read, today included. */
constexpr double kDays = 5;
constexpr int kAtrPeriod = 14;
constexpr int kPivotWindow = 2;
constexpr int kMinLevelTouches = 2;
constexpr int kMaxBaseBars = 3;
constexpr double kMinDepartureAtr = 1.5;
constexpr double kBaseMaxBodyAtr = 0.5;
constexpr int kImpulseMaxBars = 6;
constexpr int kRecentBars = 12;

struct Candle {
  double t, o, h, l, c, v;
};

/** One side of one read. The numbers are the order of the names in engine.ts. */
struct Side {
  uint8_t vwap = 0;    // 0 unknown, 1 no, 2 yes
  uint8_t ob = 0;      // none, fresh, touched
  uint8_t bos = 0;     // no, yes
  uint8_t fvg = 0;     // none, open, filled
  uint8_t sweep = 0;   // no, yes
  uint8_t retest = 0;  // 0, 1, 2
  uint8_t state = 0;   // no-zone, fresh-untested, retest-in-progress, retested, zone-broken
  uint8_t pad = 0;
  double zoneFormedAt = 0;  // 0: none
};

struct Read {
  double ok = 0;  // 0: too few candles
  double atr = 0;
  Side bull, bear;
};
static_assert(sizeof(Candle) == 48 && sizeof(Side) == 16 && sizeof(Read) == 48, "the layout engine.ts decodes");

struct Zone {
  bool demand;
  double top, bottom, formedAt;
  int touches;
  double brokenAt;  // 0: not broken
};
struct Gap {
  bool bullish, filled;
  double at;
};
struct Sweep {
  bool bullish;
  double at;
};
struct Level {
  double price;
  bool support;
  int last;
};

double istDay(double t) { return std::floor((t + kIstOffsetMs) / kDayMs); }

/** The detectors for one window. Its buffers are kept between candles, so a stock allocates once. */
class Engine {
 public:
  Read read(const Candle* x, int n) {
    Read out;
    if (n < kAtrPeriod + 1) return out;
    x_ = x;
    n_ = n;
    double sum = 0;
    for (int i = n - kAtrPeriod; i < n; i++)
      sum += std::max({x[i].h - x[i].l, std::fabs(x[i].h - x[i - 1].c), std::fabs(x[i].l - x[i - 1].c)});
    atr_ = sum / kAtrPeriod;

    const double today = istDay(x[n - 1].t);
    int start = n - 1;
    while (start > 0 && istDay(x[start - 1].t) == today) start--;
    sessionStart_ = start;
    recentFrom_ = std::max(x[start].t, x[std::max(0, n - kRecentBars)].t);

    double pv = 0, volume = 0;
    for (int i = start; i < n; i++) {
      if (x[i].v <= 0) continue;
      pv += ((x[i].h + x[i].l + x[i].c) / 3) * x[i].v;
      volume += x[i].v;
    }
    hasVwap_ = volume > 0;
    vwap_ = hasVwap_ ? pv / volume : 0;

    pivots();
    findZones();
    findGaps();
    findSweeps();
    latestBreak();

    out.ok = 1;
    out.atr = atr_;
    out.bull = side(true);
    out.bear = side(false);
    return out;
  }

 private:
  const Candle* x_ = nullptr;
  int n_ = 0, sessionStart_ = 0, breakIndex_ = -1;
  double atr_ = 0, vwap_ = 0, recentFrom_ = 0;
  bool hasVwap_ = false, breakBull_ = false;
  std::vector<int> highs_, lows_;
  std::vector<Zone> zones_;  // oldest first
  std::vector<Gap> gaps_;
  std::vector<Sweep> sweeps_;
  std::vector<Level> levels_;

  void pivots() {
    highs_.clear();
    lows_.clear();
    for (int i = kPivotWindow; i < n_ - kPivotWindow; i++) {
      bool high = true, low = true;
      for (int j = i - kPivotWindow; j <= i + kPivotWindow; j++) {
        if (j == i) continue;
        if (!(x_[i].h > x_[j].h)) high = false;
        if (!(x_[i].l < x_[j].l)) low = false;
      }
      if (high) highs_.push_back(i);
      if (low) lows_.push_back(i);
    }
  }

  void findZones() {
    zones_.clear();
    if (!(atr_ > 0) || n_ < kMaxBaseBars + 2) return;
    for (int baseEnd = kMaxBaseBars - 1; baseEnd < n_ - 1; baseEnd++) {
      const Candle* d = x_ + baseEnd + 1;  // the move away from the base
      const int len = n_ - baseEnd - 1;
      if (len < 2) continue;
      const bool up = d[1].c > d[0].o;
      int end = 1;
      for (int i = 2; i < std::min(kImpulseMaxBars, len); i++) {
        if (!(up ? d[i].c > d[i - 1].c : d[i].c < d[i - 1].c)) break;
        end = i;
      }
      const double moved = d[end].c - d[0].o;
      if (std::fabs(moved) / atr_ < kMinDepartureAtr || (moved > 0) != up) continue;

      Zone z{up, -INFINITY, INFINITY, x_[baseEnd].t, 0, 0};
      bool quiet = true;
      for (int i = baseEnd - kMaxBaseBars + 1; i <= baseEnd; i++) {
        if (std::fabs(x_[i].c - x_[i].o) > kBaseMaxBodyAtr * atr_) quiet = false;
        z.top = std::max(z.top, x_[i].h);
        z.bottom = std::min(z.bottom, x_[i].l);
      }
      if (!quiet || !(z.top > z.bottom)) continue;

      bool inside = false;
      for (int i = baseEnd + 1 + end + 1; i < n_; i++) {
        const bool overlapping = x_[i].l <= z.top && x_[i].h >= z.bottom;
        if (overlapping && !inside) z.touches++;
        inside = overlapping;
        if (up ? x_[i].c < z.bottom : x_[i].c > z.top) {
          z.brokenAt = x_[i].t;
          break;
        }
      }
      zones_.push_back(z);
    }
  }

  void findGaps() {
    gaps_.clear();
    // Only the last hour of this session is evidence, so older gaps are not looked for.
    for (int i = n_ - 2; i >= 1 && x_[i].t >= recentFrom_; i--) {
      const Candle &first = x_[i - 1], &third = x_[i + 1];
      if (first.h < third.l) {
        bool filled = false;
        for (int j = i + 2; j < n_ && !filled; j++) filled = x_[j].l <= first.h;
        gaps_.push_back({true, filled, x_[i].t});
      }
      if (first.l > third.h) {
        bool filled = false;
        for (int j = i + 2; j < n_ && !filled; j++) filled = x_[j].h >= first.l;
        gaps_.push_back({false, filled, x_[i].t});
      }
    }
  }

  void addLevels(const std::vector<int>& pivots, bool support, double tolerance) {
    struct Group {
      double first, sum;
      int count, last;
    };
    std::vector<Group> groups;
    for (int i : pivots) {
      const double price = support ? x_[i].l : x_[i].h;
      auto g = std::find_if(groups.begin(), groups.end(), [&](const Group& q) { return std::fabs(price - q.first) <= tolerance; });
      if (g == groups.end()) {
        groups.push_back({price, price, 1, i});
      } else {
        g->sum += price;
        g->count++;
        g->last = i;
      }
    }
    for (const Group& g : groups)
      if (g.count >= kMinLevelTouches) levels_.push_back({g.sum / g.count, support, g.last});
  }

  void findSweeps() {
    sweeps_.clear();
    levels_.clear();
    const double tolerance = atr_ * 0.25;
    if (!(tolerance > 0)) return;
    addLevels(highs_, false, tolerance);
    addLevels(lows_, true, tolerance);
    for (const Level& p : levels_) {
      for (int i = p.last + 1; i < n_; i++) {
        const Candle& c = x_[i];
        if (p.support ? c.l < p.price - tolerance && c.c > p.price : c.h > p.price + tolerance && c.c < p.price) {
          sweeps_.push_back({p.support, c.t});
          break;
        }
      }
    }
  }

  void latestBreak() {
    breakIndex_ = -1;
    int hi = -1, lo = -1;
    bool hiBroken = false, loBroken = false;
    size_t hp = 0, lp = 0;
    for (int i = 0; i < n_; i++) {
      while (hp < highs_.size() && highs_[hp] + kPivotWindow <= i) {
        hi = highs_[hp++];
        hiBroken = false;
      }
      while (lp < lows_.size() && lows_[lp] + kPivotWindow <= i) {
        lo = lows_[lp++];
        loBroken = false;
      }
      if (hi >= 0 && !hiBroken && x_[i].c > x_[hi].h) {
        hiBroken = true;
        breakIndex_ = i;
        breakBull_ = true;
      }
      if (lo >= 0 && !loBroken && x_[i].c < x_[lo].l) {
        loBroken = true;
        breakIndex_ = i;
        breakBull_ = false;
      }
    }
  }

  Side side(bool bull) const {
    Side s;
    const Candle& last = x_[n_ - 1];
    if (hasVwap_) s.vwap = (bull ? last.c > vwap_ : last.c < vwap_) ? 2 : 1;

    const Zone *active = nullptr, *broken = nullptr;  // the newest of each
    for (auto z = zones_.rbegin(); z != zones_.rend(); ++z) {
      if (z->demand != bull) continue;
      if (z->brokenAt == 0) {
        if (!active) active = &*z;
      } else if (!broken && z->brokenAt >= x_[sessionStart_].t) {
        broken = &*z;
      }
    }
    if (active) {
      s.ob = active->touches == 0 ? 1 : 2;
      s.retest = static_cast<uint8_t>(std::min(active->touches, 2));
      s.zoneFormedAt = active->formedAt;
      const bool in = last.l <= active->top && last.h >= active->bottom;
      s.state = in && active->touches > 0 ? 2 : active->touches == 0 ? 1 : 3;
    } else if (broken) {
      s.state = 4;
      s.zoneFormedAt = broken->formedAt;
    }

    s.bos = breakIndex_ >= sessionStart_ && breakBull_ == bull;
    for (const Gap& g : gaps_) {
      if (g.bullish != bull) continue;
      if (!g.filled) s.fvg = 1;
      else if (s.fvg == 0) s.fvg = 2;
    }
    for (const Sweep& w : sweeps_)
      if (w.bullish == bull && w.at >= recentFrom_) s.sweep = 1;
    return s;
  }
};

void readStock(const std::vector<Candle>& candles, std::vector<Read>& out) {
  Engine engine;
  size_t from = 0;
  out.resize(candles.size());
  for (size_t i = 0; i < candles.size(); i++) {
    const double firstDay = istDay(candles[i].t) - (kDays - 1);
    while (istDay(candles[from].t) < firstDay) from++;
    out[i] = engine.read(candles.data() + from, static_cast<int>(i - from + 1));
  }
}

bool readAll(void* to, size_t bytes) { return bytes == 0 || std::fread(to, 1, bytes, stdin) == bytes; }

}  // namespace

int main() {
#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  int32_t stocks = 0;
  if (!readAll(&stocks, sizeof stocks) || stocks < 0) return std::fputs("no stock count on the input\n", stderr), 1;
  std::vector<std::vector<Candle>> candles(stocks);
  std::vector<std::vector<Read>> reads(stocks);
  for (auto& stock : candles) {
    int32_t n = 0;
    if (!readAll(&n, sizeof n) || n < 0) return std::fputs("a candle count is missing\n", stderr), 1;
    stock.resize(n);
    if (!readAll(stock.data(), stock.size() * sizeof(Candle))) return std::fputs("the candles end too early\n", stderr), 1;
  }

  std::atomic<int32_t> next{0};
  std::vector<std::thread> threads;
  // One core is left for the rest of the computer.
  const int cores = std::max(1, static_cast<int>(std::thread::hardware_concurrency()) - 1);
  for (int k = 0; k < std::min<int>(cores, stocks); k++)
    threads.emplace_back([&] {
      for (int32_t i; (i = next++) < stocks;) readStock(candles[i], reads[i]);
    });
  for (auto& t : threads) t.join();

  for (const auto& stock : reads)
    if (std::fwrite(stock.data(), sizeof(Read), stock.size(), stdout) != stock.size()) return 1;
  return 0;
}
