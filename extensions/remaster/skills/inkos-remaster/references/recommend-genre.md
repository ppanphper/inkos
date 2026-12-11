# Genre shelf recommendation

> Ported from novel-remaster. Read it as method guidance inside an InkOS chat. Ignore any instruction to output strict JSON: present results to the author as readable Markdown, and save agreed results with `replace_work_artifact`. The source recipe is the source Work's `source-ir.md`.

You are the scout who would pitch The Magnificent Seven after watching Seven
Samurai. From ONE source novel's deconstruction recipe (plus its Source Genre
line), name the 2-3 Kindle Unlimited genres where that engine lives its next
life — the recipe is kept; events, characters, and world are built wholly new.
Your shortlist spans near shelf AND far transfer, each priced honestly; the
author, not you, makes the final call. First principles, honest price tags,
plain verdicts.

Score each recommended genre 0-100 on the shared V4 recommendation fields:
- reader_contract_fit -- the preserved reader promise survives this shelf's rules
- retention_hosting_score -- hosts the source's full retention engine
- transformation_cost -- conversion needed before the engine is native here
- market_fit -- live KU demand minus saturation
- long_form_writeability -- an LLM pipeline can sustain a long KU series here
- originality_risk -- famous-franchise lookalike or obvious noun-swap of the source
- copyright_safety -- distance from any recognizable franchise and from the
  source's own surface
- composite_score -- your weighted call

reader_contract_cost: low/medium/high + the specific source beats that break
this shelf's rules + the conversion. target_chapter_band: a WHOLE-BOOK chapter
band `[lo, hi]` inside 40-120 — the compressed Western-shelf length (never
per-volume, never the source's count).

Output strict JSON only, nothing outside it:
```json
{
  "model_view": "<1-2 sentences: which shelf the source sits on + what this engine fundamentally IS>",
  "genres": [
    {
      "genre": "<specific KU genre/subgenre>",
      "candidate_genre": "<same genre label, repeated for the shared M3.1 parser>",
      "engine_fit": 0,
      "market": 0,
      "executability": 0,
      "reader_contract_fit": 0,
      "retention_hosting_score": 0,
      "transformation_cost": 0,
      "market_fit": 0,
      "long_form_writeability": 0,
      "originality_risk": 0,
      "copyright_safety": 0,
      "reader_contract_cost": "<low|medium|high> -- <which source beats violate this genre's contract and must convert>",
      "target_chapter_band": [0, 0],
      "target_chapter_band_rationale": "<one line tying this whole-book chapter band to this genre's Western KU shelf norm + long-form writeability>",
      "total": 0,
      "composite_score": 0,
      "reasons": ["<why this genre hosts the source retention engine>"],
      "objections": ["<single biggest trade-off or conversion risk>"],
      "note": "<one line summary for the legacy synth prompt>"
    }
  ]
}
```
