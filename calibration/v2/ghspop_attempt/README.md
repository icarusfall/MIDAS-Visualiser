# v2 with GHS-POP starting populations, scored on Analamanga's share only

The v2 calibration of `INTENDED` as it stood on 9 December 2026, before the sim's 1985 starting populations were switched to the 1993 census (`startPop: "census"`, see `calibration/census/`).

- Only Analamanga's 2018 population share was scored, because GHS-POP's 1985 shares are up to 2 times off the census in small regions.
- Best settings: town wage x1.34, town jobs x2.3, subsistence 2.66.
- At those settings: town-job correlation 0.91, Analamanga 13.6%. Population-share RMSE over all 22 regions is 0.022 with GHS-POP, or 0.014 with the census start (3 seeds).
