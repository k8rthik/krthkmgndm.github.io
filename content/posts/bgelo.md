---
title: "bgelo: an elo engine for board game night"
date: "2026-08-03"
description: "Building a rating system for board games."
slug: "bgelo"
active: 1
---

My friends and I log every board game we play in [BG Stats](https://www.bgstatsapp.com/). We're also a group of stats nerds who love to compete. The obvious result was going to be a totally-accurate, statistically-backed ranking system between us (with a much too small sample size). Naturally, I built bgelo, a rating engine that turns our raw logs into the ratings you can see [here](/bgelo).

# The pipeline at a glance

```
BG Stats app (phone)
      │  JSON export
      ▼
refresh.py ── ingest export, back up the previous one
      │
      ├──▶ BGG API ──▶ community complexity weights
      │               (cached in data/bgg_weights.json)
      ▼
engine.py ── one chronological pass over every play
      │
      │  per play:
      │   ranking.py     seats → finishing order (or reject)
      │   profiles.py    game weight W (BGG × curated skill)
      │   experience.py  familiarity → table confidence C
      │   scorebook.py   walk-forward score spread → margin G
      │   glicko.py      pairwise Glicko-1 update, × W·C·G·D
      │   uncertainty.py sigma aging between a player's plays
      ▼
stats.py ── per-play history + career summaries
      │
      ├──▶ sanity.py    six model-assumption checks
      ├──▶ calibrate.py walk-forward backtest & grid search
      ▼
viz.py ── dashboard payload (series, events, playLog, …)
      │
      ▼
site_sync.py ──▶ data/elo.json ──▶ keerthik.dev/bgelo
```

# Which plays get rated

BG Stats plays are inconsistent. Some have explicit ranks, most have only scores, and some have only a winner flag. The engine tries those in that order to get a finishing order, and tied players share a rank. If the fields contradict each other, the play is flagged or rejected. The engine never guesses an order.

Plays marked ignored in BG Stats show up in the play log and are never rated. Anonymous seats are rated as guests who start fresh at 1000 every time and are never saved.

# Pairwise Glicko-1

Elo is defined for two players. Board game night is four to six. bgelo uses the standard decomposition, which treats every n-player play as all C(n,2) pairwise matchups. Finish 2nd of 5 and you beat three people and lost to one, and each pair is scored like a tiny two-player game. A tie scores 0.5 for both players. Every pair carries a base weight of 1/(n−1) so a six-player game doesn't move your rating three times as much as a duel.

The first version of the updater was classic fixed-K Elo with a hand-rolled "provisional" accelerator for new players. I dropped it for two reasons. The accelerator was ad hoc, with no principled way to say when someone stops being provisional. And a 2-play hot-streaker looked exactly as credible on the leaderboard as a 60-play veteran. Glicko-1 fixes both by giving every rating a deviation σ, which measures how unsure the system is about that rating. σ does three jobs:

- **Your σ sets your speed.** New players start at σ = 180 and converge fast. Established players are stable, with σ floored at 40 so the system never claims more precision than that. This replaces the provisional accelerator.
- **Your opponent's σ discounts their evidence.** Glicko's g-factor shrinks the update when the opponent's rating is uncertain, because beating a total unknown proves little.
- **σ shrinks by the information the play carried.** The confidence interval on the dashboard is ±1.645σ, a 90% interval, so it comes from the same number that drives the updates.

The per-pair update is textbook Glicko-1 with one addition. Each pair's weight includes four context multipliers:

```
w = W(game) · C(table) · G(margin) · D(duration) / (n − 1)
```

The next four sections cover one multiplier each.

# Game weight (W)

Not all games are equally skill-testing. A casual game of Anomia should not move ratings like three hours of Indonesia. Each game gets a multiplier between 0.5 and 1.5 built from two axes:

- **Complexity**: the BGG community weight (1–5), a popular measure of rules overhead and strategic depth.
- **Skill intensity**: a hand-curated 0–1 rating of how much of the outcome the rules leave to skill rather than luck. Terra Mystica has zero variance after setup, while a streak of lucky rolls can make or break a game of Catan. Every curated rating has a written rationale.

The weight is 35% normalized complexity and 65% skill intensity. The split is primarily to correct for games with low rules overhead but high strategic depth. Diplomacy is mid-weight on BGG but nearly pure skill, both tactically and politically. Catan is as "heavy" as Dominion but dice-dominated.

# Table confidence (C)

We can only trust the game results to reflect skill level once players have had a chance to learn the rules and make intentional strategy decisions. It is very difficult to compare two strategic decisions on the first few plays of a new board game, so I indexed familiarity as a saturating curve on prior plays of *that game*: f = n/(n+2). Two subtleties:

- **Seeding.** BG Stats flags a player's first-ever play of a game. If someone's first *logged* play isn't flagged new, they had unlogged history, so they're seeded with 2 prior plays instead of 0.
- **The table aggregate.** It starts from the mean familiarity (base 0.35 + 0.65·mean), then applies a spread penalty of up to 35% when familiarity at the table is maximally uneven. A veteran pubstomping a first-timer proves nothing of their overall skill, just their familiarity with the rules. The result is clamped to 0.2–1.0.

An all-newbie table is dominated by noise, while an all-veteran table is where results mean something. Both the update *and* the σ shrink scale with C, so low-confidence games neither move you much nor make the system more sure of you.

# Margin of victory (G)

A 6-point win is a brutal victory in Twilight Imperium and a rounding error in Indonesia, so raw score gaps are meaningless across games. Scores have to be normalized per game.

The scorebook keeps running score statistics for each game with Welford's algorithm. It is walk-forward, so a play is only compared against scores logged before it. A game's distribution isn't trusted until it has 6 scores across 2 distinct plays. After that, a pair's score gap is divided by that game's typical spread, and a gap of 3 standard deviations earns the full multiplier.

The span is deliberately gentle, 0.8–1.2. The first version was 0.6–1.4 and the backtest said it made predictions *worse*. Score gaps are noisier than they feel. The gentle version neither helps nor hurts predictions, and it stays for a non-statistical reason, which is that it makes updates feel fairer at the table. I allow that trade only because the backtest shows it costs nothing.

# Duration (D)

D = √(minutes/60), capped at 1.0. A 10-minute filler moves ratings about 40% as much as an hour-long game. The cap means marathons earn no bonus. Twilight Imperium is long, but a longer game doesn't say more about any one pair. When a play has no logged duration, the average of the game's BGG minimum and maximum playtime stands in, and the play is flagged as estimated. Duration weighting also made no difference in the backtest, and it is also kept for fairness.

# Two clocks

Two different clocks run through the engine:

- **The rating timeline is cumulative rated table-hours.** The dashboard's x-axis advances only when rated plays happen, and rejected plays advance nothing. An hour of Brass and an hour of Anomia move the clock equally. The weights decide how much each hour moves ratings.
- **Uncertainty ages on calendar days.** Between a player's plays, σ² grows by 10 per idle day until σ is back at the prior of 180. Vanish for six months and you're statistically a stranger again. I backtested the growth rate, and 0, 50, and 100 per day all scored worse.

# Calibration

Every knob above is a chance to fool myself, so every one of them has to pass a walk-forward backtest. The backtest replays history chronologically. Before each rated play it emits a win probability for every pairwise matchup, using only information available before that play. Those forecasts are scored against what happened with log loss, where a coin flip scores 0.693, and with Brier score. A grid search sweeps the numeric knobs. It also switches off whole mechanisms (game weight, confidence, margin) to see which ones improve predictions.

Findings that shaped the defaults:

- Aggressive margin (0.6–1.4) predicted worse than no margin at all. Gentle margin is neutral and kept for table-feel.
- Duration weighting is neutral and kept for table-feel.
- Confidence and game weight both improve predictions, and the sanity suite below tests their premises directly.
- Current defaults call 62.5% of decisive pairwise matchups correctly against the 50% baseline. For a domain this dice-soaked, I'll take it.

Guest pairings update ratings but are excluded from the calibration score, which only grades the model on persistent identities. The model is designed to know nothing about a guest, so scoring its forecast against one would only add noise.

# The sanity suite

Calibration says the parameters predict well *now*. The sanity suite checks whether the model's assumptions hold in this group's actual data. It runs inside the test suite, so a new export that breaks an assumption fails CI.

1. **Calibration.** When the model says 70%, does the favorite win about 70%?
2. **Discrimination.** Do bigger rating gaps predict outcomes better than small ones?
3. **Convergence.** Do per-play rating moves shrink as evidence accumulates?
4. **Confidence premise.** Are high-C tables more predictable?
5. **Weight premise.** Are high-W games more predictable?
6. **Retrodiction.** Does final rating order agree with season win share among the regulars?

Numbers 4 and 5 are the interesting ones. They test the *belief* the code encodes rather than the code. If my skill-intensity ratings were fantasy, check 5 is where it would show.

# The dashboard

The engine emits one JSON payload: per-player rating series over the playtime axis, per-play events with every seat's delta, rank and deviation, session summaries, head-to-head records among the regulars, per-game profiles, and the all-plays `playLog`. `site_sync` copies it into this site's repo as `data/elo.json`, which the site never edits by hand, and the [dashboard](/bgelo) renders it.

Every number on the dashboard is derived from the payload by pure, tested functions (as-of-date filtering, records, the games table). A data-invariants test suite also runs against the real payload on every push. Series must reconcile with per-seat deltas, ranks must start at 1, and the `playLog` must mirror rated events one-for-one. When an export change breaks one of these, the test fails before the page can render it wrong.

# What survived the backtest

The main lesson hasn't changed since the first version of this post. Every mechanism I added because it *felt* right had to go through the backtest, and the two that survived on feel alone, margin and duration, stay only because the backtest shows they do no harm. Nobody audits a model harder than the guy it says is losing.
