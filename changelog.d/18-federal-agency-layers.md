- Add five US layers to the Data Library and the HealthScope dashboard: disaster
  declarations by county (FEMA), road closures and work zones in 21 states (US
  DOT's feed registry), community health centers (HRSA), people who may need
  extra help by county (Census Bureau) and storm damage reports (NOAA) (parkmee, #18).
- A Data Library entry can merge the road agencies' feeds the US DOT registry
  lists (`wzdx`), keep only recent records (`source.withinDays`) and list every
  record an area has on one card (`source.join.gather`) (parkmee, #18).
- Add public schools, private schools, colleges (NCES), Head Start preschools
  (HHS) and farms and livestock by county (USDA), and list Superfund sites in
  the HealthScope dashboard. Superfund sites now come from EPA's current
  National Priorities List, with each site's status (parkmee, #18).
- A Data Library entry can filter, trim and spell out its records
  (`source.only`, `source.keep`, `source.codes`) and draw one place's several
  records once (`source.gather`) (parkmee, #18).
