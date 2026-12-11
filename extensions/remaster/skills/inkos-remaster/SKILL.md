---
name: inkos-remaster
description: 拆书仿写：基于 remaster 拆书结果推荐欧美题材与设定、制定改编方案，并建成可写作的 InkOS 英文书。Use when the author works in a remaster source Work or asks to adapt a deconstructed novel into a new Western book.
---
# Remaster: from source deconstruction to a ready-to-write book

The active source Work holds `source-ir.md`, produced by `remaster compile`: logline, synopsis, story threads, characters, setting bible and a per-chapter ledger of the source novel. The goal is a new English book for Royal Road or Kindle Unlimited readers that keeps the source's recipe and builds events, characters and world anew. You do not write chapter prose.

## Working rules

- The author decides. Offer two or three options with honest trade-offs and wait for an explicit choice before moving to the next stage.
- Discuss in the author's language. Everything written for the new book is in English.
- Keep the source's recipe, move its structure, rebuild its expression. Never carry source proper names, signature objects, catchphrases or recognizable scene chains into new-book content. Build a forbidden-name list from `source-ir.md` (characters, aliases, places, organizations) and check every saved document against it.
- Save each agreed result before moving on; do not leave decisions only in chat. Overwrite the whole artifact with the agreed version, never a partial patch.
- Read `source-ir.md` in pages. Start with the logline, synopsis, threads, characters and setting bible; open ledger rows only when a decision depends on them.

## Stages

1. **Read the engine.** Summarize for the author what the source delivers to readers: core promise, conflict engine, reveal ladder, relationship dynamic, pacing signature. Note which parts are generic recipe and which are source-specific surface.
2. **Choose the shelf.** Load `references/recommend-genre.md` and `references/genre-registry.md`. Propose two or three Western genres spanning a near shelf and a far transfer, each with fit, market, conversion cost, risks and a whole-book chapter band. Royal Road favors serialized progression fantasy and LitRPG; Kindle Unlimited favors romance subgenres and romantasy. Save the comparison and the author's choice to `recommendation.md`.
3. **Choose the setting.** Load `references/setting-method.md`. Offer three setting candidates for the chosen genre seen through the commercial, structural, emotional and differentiation lenses. After the author picks, grow it into a world shell with `references/world-shell.md`. Append both to `recommendation.md`.
4. **Plan the adaptation.** Load `references/adapt-method.md` and `references/genres/<code>.md` for the chosen code (`generic.md` when none fits). Produce `adaptation-plan.md` with: title and logline; lead identities; a character map (each major character's story function, desire, fear, wound and new English name); world rules with their costs; the volume table (below); opening engine contract for chapters 1–3; one beat sheet per volume; reader-contract conversions; debt registry of planted questions with planned payoff volumes; cut list; forbidden names. Iterate until the author explicitly approves the plan.

   The volume table is read by `remaster outline`, so keep this exact heading and these exact columns, one row per volume, chapters numbered continuously across the whole book:

   ```
   ## Volume table

   | Volume | Title | Chapters | Words per chapter | Source chapters |
   |---|---|---|---|---|
   | 1 | The Debt Collector | 1–40 | 2500 | C001–C060 |
   ```

   `Source chapters` is the source chapter range this volume adapts, from the ledger in `source-ir.md`; ranges are continuous and may be uneven when the plan compresses or expands parts of the source.
5. **Build the book.** After approval, call `create_work` with the `longform-novel` profile, language `en`, and the full approved plan as the brief, then create the book foundation. Compare the generated foundation with the plan and correct it with `write_truth_file`:
   - `outline/story_frame.md`: premise, world shell, rules and their costs, lead dynamic.
   - `outline/volume_map.md`: one `## Volume N · Title` per volume and `### Chapters a–b · heading` sections that follow the beat sheets.
   - Role cards: one card per mapped character, in the role directories the foundation already created (InkOS currently uses `roles/主要角色/` and `roles/次要角色/` even for English books; use `roles/major/` and `roles/minor/` only if those exist instead). Do not create both.
   - `pending_hooks.md`: the debt registry.
   Then run the forbidden-name check on these files and report any hit.
6. **Hand over.** Tell the author the book id and that per-chapter outlines come from `remaster outline --book <bookId> --source <sourceId> --volume 1`, which writes chapter cards into `volume_map.md` for review in Truth Files.
