# reconz_data

- `raw_reconz_data.csv`: Every reconstructed solve exported from reconz.
- `competitor_competition_over_15.csv`: Each solver-competition pair with more than 15 3x3 solves.
- `reconz_3x3_over_15.csv`: The 3x3 solves from those solver-competition pairs.
- `reconz_3x3_filtered.csv`: The CFOP, ZZ, and ZB solves from `reconz_3x3_over_15.csv` that are sub 10 seconds and 80 moves or fewer, with slow outliers removed. Kept one fast outlier (Matty solve #6365).
- `ll_step_times.csv`: One row per last layer step from `reconz_3x3_filtered.csv`. F2L is solved before and after every step. Leaves out AUF-only steps, steps with turns that combine or cancel, and solves with bad timestamps. `pnpm fit-ll-speed` reads it.
