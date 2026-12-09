# Census figures (RGPH-3, 2018, INSTAT, published October 2021)

Taken from three volumes of the 2018 census report (private copies in `docs/`):

- *Etat et Structure de la Population* (ESP)
- *Caractéristiques Economiques de la Population* (CEP)
- *Migration à Madagascar* (MIG)

## regional_population_1993_2018.csv

- `pop1993`, `pop2018`: population in ordinary households by region, from ESP Tableau 2.9. INSTAT rebuilt the 1993 figures from the 1993 census's district counts, because the regions did not exist in 1993.
  - The 2018 column matches Tableau 2.2, which is already used in `v2/targets.json`, for every region. That confirms the rows were read in the right order from a scrambled PDF layout.
  - The regions sum to the national totals (12,238,914 and 25,674,196) to within rounding.
- `province_rate_1975_1993_pct`: the province's average annual growth rate from 1975 to 1993 (ESP Tableau 2.6).
- `est1985`: an estimate of each region's 1985 population: the 1993 figure taken back 8 years at its province's 1975–93 rate. The national total comes to 9.87 million, against GHS-POP's 10.30 million.
- `share1985_est`, `share1993`, `share2018`: each region's share of the national total.
- `share1985_ghspop`: the sim's current starting shares, from `Data/1985_MDG_GHSPop_totals_by_region.csv`.
- `share_ratio_2018_1993`: how much each region's share grew or shrank between the 1993 and 2018 censuses.
  - This mixes net migration with differences in fertility and mortality.
  - The report says Diana, Ihorombe and Bongolava have high fertility (4.0–4.5 children per woman) **and** a positive migration balance.
  - Without regional birth and death rates, this ratio can't be read as migration alone.

## employed_2018_by_region.csv

- Employed people aged 15–59, urban and rural, by region, from CEP Tableau 5.3.
- Urban, rural and total sum correctly for every region and nationally (1,709,676 + 8,029,215 = 9,738,891).
- The urban share of employment correlates 0.99 with `urban_share_2018` in the targets, and is about 2 points lower. That confirms the target rather than replacing it.

## migration_matrices_2018.csv and migration_by_region_2018.csv

From the third volume, *Migration à Madagascar* (MIG), annex Tableaux A.9–A.11. Each is a matrix of people by region of origin and region of residence in 2018:

| `type` | Table | Origin is the region... |
|---|---|---|
| `lifetime` | A.9 | of birth |
| `earlier` | A.10 | of residence before the last 12 months (*migration ancienne*) |
| `recent` | A.11 | of residence 12 months before the census (*migration récente*) |

- The diagonal (`origin == destination`) counts moves between districts within a region. For `lifetime`, it also counts everyone still living in the region they were born in.
- The PDF pages are rotated, and blank cells make the plain-text layout unreadable. The cells were placed from each number's position on the page (pypdf).
  - Every column sums to the table's printed *Entrée (effectif)*, and every row to its printed *Sortant (effectif)*, for all three tables.
- `migration_by_region_2018.csv` gives, for each region and table: in, out and net (off-diagonal only), plus the recent within-region moves.
  - `pop2018` is from ESP Tableau 2.9.

Headline figures:
- **Moves between regions in the 12 months before the census: 223,988, or 0.87% of the population.** A further 173,275 people moved between districts within a region.
- Recent net migration per person correlates 0.97 with lifetime net migration across the 22 regions.
- **Senders:** the highlands (Vakinankaratra, Amoron'i Mania, Itasy, Haute Matsiatra) and Androy.
- **Receivers:** Analamanga, Ihorombe, Bongolava, Boeny, Diana, Atsinanana and Betsiboka.
- **Atsimo-Andrefana** is roughly balanced (lifetime −0.4%, recent −0.12% a year). **Menabe** is a mild receiver (lifetime +3.2%).

## What these volumes do not contain

- **Regional birth and death rates.** These are in the fertility and mortality volumes.
- `docs/MDG_Livelihood_breakdown.pdf` is a single page: CEP Tableau 7.7, the employment sector of working *children*, urban and rural. It isn't useful for the model.
