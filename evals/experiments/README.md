# Tried and not kept: refuse a question by its words

**Idea.** If the words for the thing that was asked ("salary", "password") are in no cited
record, refuse the question. Questions that an existing rule understands (delivery, blocker,
policy, newest, dates) were left to that rule.

```bash
pnpm eval:abstention-experiment
```

| Questions | Measure | Without the rule | With the rule |
| --- | --- | --- | --- |
| Development (the rule was designed on these) | refused, of 12 that cannot be answered | 2 | 9 |
| | refused wrongly, of 30 | 0 | 0 |
| Held-out (committed before the rule) | refused, of 30 that cannot be answered | 0 | 15 |
| | refused wrongly, of 30 | 1 | **13** |
| | answers with all facts, of 30 | 20 | **12** |

**Decision: not kept.** On new questions it refuses good and bad questions at about the same
rate. A warning from the same signal would mark good answers as often as bad ones. The
development result was overfitting: the list of question words was shaped by those cases.

The held-out set has now been used once for a decision. A later rule needs a new set for a
clean measure. Comparing words cannot tell a missing fact from another word for a recorded
one. The next step was a model that judges "do these records answer this question?". The owner
approved its cost. It is optional and off by default: see `pnpm eval:judge` and the README.
