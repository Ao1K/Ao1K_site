# F2L cases that need a solution

In each of these cases, a solve in `utils/reconz_data/reconz_3x3_filtered.csv` solved the pair next, but no alg in `public/recon/compiled-f2l-algs.json` solves it. The list covers stages labeled `1st pair` to `4th pair`. XCross and ZBLS stages are left out. Unsolved pairs that the solver didn't pick are not listed, since a case with no alg is assumed to be a bad one.

Each hash uses the format in `hash-system.md`, written as the query from `buildF2LPairQueries` sees it. A `.` matches any character. The other characters are the cross, the pairs that were already solved, and the unsolved pair. When a piece of the unsolved pair is in the U layer, the pair's characters are in the AUF-canonical form from `auf-canonical-search.md`. Solves are reconz ids. Cuber's solutions are the moves of each solve's pair stage, in the same order as the ids.

Each link opens the recon page on localhost with a scramble that reaches the state from the first listed solve. The scramble is in standard orientation, and the cross is on the bottom. Only the listed pair has no suggestion. The recon page still suggests algs for the other unsolved pairs.

| Hash | Pair | Solves | Cuber's solutions | Link |
| --- | --- | --- | --- | --- |
| `....efgh.jil.....qtvabcdef` | BR | #7879, #8050 | `U R U' R' U R' U' R U R' U' R` | [open](http://localhost:3000/recon?scramble=F2_U2_R_U2_B2_L_D2_L-_B2_R-_U2_R-_F2_U_R-_F_R2_F-_D_R-_U-_D-) |
| `....efgh.jkl.....qtnabcdef` | BR | #7881, #11637 | `R U R' D' R U' R' D`| [open](http://localhost:3000/recon?scramble=F2_L2_F_B2_L2_B_U2_F_R2_D-_R-_D_F_B_R-_F-_R-) |
| `....efgh..jl......tvabcdef` | BR | #4157 | `L' U' L U' R' U' R U R' U' R` | [open](http://localhost:3000/recon?scramble=F2_U2_B_R2_L2_D2_F-_D2_F_R2_F-_R2_B-_R2_L2_U-_B-_L_F-_L-_F-_U2) |
| `....efgh.j.......v..abcdef` | GO | #8888 | `R' U' R U' D R U' R' D'` | [open](http://localhost:3000/recon?scramble=F2_U_R2_B2_D_R2_D_B2_R2_U-_F2_U2_B-_R2_D-_B_U2_B2_R_D_B2_U2) |
| `....efgh.jkl.....mtwabcdef` | GO | #7909 | `R U R' U' D R U R' D'` | [open](http://localhost:3000/recon?scramble=F2_D-_F2_D-_B2_F2_U2_R2_U-_B2_R2_D2_L2_D-_R2_B-_R_B-_R_B_R_B) |
| `....efghi.k.....p..wabcdef` | RG | #7909 | `y' R U' R' U D' R U' R' D` | [open](http://localhost:3000/recon?scramble=L2_D-_R2_B2_F2_U_R2_B2_D_L2_B2_U_R2_U-_B_L_U2_B_R_B_R_L) |
| `....efghi.kv....n.swabcdef` | OB | #7845 | `L' U L y' L' U L U' L' U L` | [open](http://localhost:3000/recon?scramble=F2_D_L2_D-_B2_U_B2_U_F2_U2_L2_D-_R_B_R-_D2_F_D2_L-_D_F_L-) |
| `....efghj.k.....o..wabcdef` | RG | #6324 | `L' U' L U' R U' R' U R U' R'` | [open](http://localhost:3000/recon?scramble=R2_B2_L2_B2_D-_F2_U-_B2_U_B2_L2_U-_R-_L-_U-_B2_L_F_U_R_F2_B2) |
| `....efghxjk.....oq.wabcdef` | RG | #7885 | `y' F U' R' U' R U R' U' R F'` | [open](http://localhost:3000/recon?scramble=U_B2_U_B2_D-_F2_U-_R2_F2_R2_F2_D_B2_L-_D-_B-_D_B2_L_B2_R2) |
