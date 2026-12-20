# AyosReport — Report Routing & Agency Contact Matrix

A working transparency reference: **for a report about a given issue, made in a given place, which office receives it, through which channel, and at what address.**

This document mirrors the code — it is not a second home for these values. If an address, hotline or portal changes, edit the source file and refresh the matching table here.

| Section | Source of truth |
|---|---|
| §1 Report issue → responsible office | `lib/agencies.ts` (`CATEGORY_LABELS`, `deduceAccountableAgency`) |
| §2 National agency directory | `lib/agencies.ts` (`AGENCIES`) |
| §3 Regional utility overrides | `lib/phProvincialAgencies.ts` (`resolveRegionalAgencyInfo`) |
| §4 Automated dispatch (city → province → region → agency → default) | `lib/reportDispatch/recipients.ts`, `recipients.data.ts` |
| §5 In-app escalation channels | `components/AgencyContactActions.tsx` |

**Legend**

- `—` — not set in the data.
- **Dial** — the number fed to `tel:` when the citizen taps "Call".
- **SMS** — the number fed to `sms:` when a text option is offered.
- `†` — generic tier fallback used when no named office/utility matches the location.
- **Social** — stored in the data as `socialHandle`, never rendered by any UI component; listed here only so the record is complete.

---

## §1 Report issue → responsible office

Every report category has a default agency. The deterministic rule engine (`deduceAccountableAgency`) can move a report off the default when the pinned location and wording point to a different office — those rules are summarised in the last column.

| Category | Default agency | Rule-based reroutes |
|---|---|---|
| Roads & potholes (`roads_potholes`) | DPWH | National arterial → DPWH; provincial road outside NCR → Provincial LGU; local street → LGU & Barangay; NCR arterial adds MMDA as secondary |
| Spaghetti wires & utility poles (`spaghetti_wires`) | Meralco / Electric Co-op | Fibre / telco wording → Telco & DICT; otherwise regional electric co-op by location |
| Flooding & clogged gutters (`flooding_drainage`) | LGU & Barangay | NCR floodway / pumping station / estero → MMDA; national highway outside NCR → DPWH; provincial road → Provincial LGU |
| Uncollected trash (`garbage_sanitation`) | LGU & Barangay | NCR arterial → MMDA |
| Broken streetlights & power (`streetlights_power`) | LGU & Barangay | Transformer / brownout wording → Meralco / Electric Co-op; NCR arterial → MMDA |
| Public transit & stations (`public_transit`) | DOTr & LTFRB | — |
| Burst water pipes & sinkholes (`water_leaks`) | Water utility | Regional water district / concessionaire resolved by location |
| Damaged sidewalks & open manholes (`sidewalk_hazards`) | LGU & Barangay | NCR arterial / MMDA busway → MMDA |
| Illegal parking & obstructions (`illegal_parking_obstruction`) | LGU & Barangay | NCR arterial / Mabuhay lane → MMDA |
| Easement & sidewalk encroachment (`encroachment_easement`) | LGU & Barangay | Creek / river / estero wording → MMDA (NCR) or DENR-EMB (outside NCR) |
| Traffic signals, signs & markings (`traffic_signals_signs`) | LGU & Barangay | NCR intersection / arterial → MMDA; national highway outside NCR → DPWH |
| Bridges & public structures (`bridges_structures`) | LGU & Barangay | Bridge / flyover / overpass / seawall → DPWH; provincial road → Provincial LGU |
| Fallen trees & vegetation (`fallen_trees_vegetation`) | LGU & Barangay | Power-line wording → Meralco / Electric Co-op; national highway → DPWH; provincial → Provincial LGU |
| Waterway pollution & runoff (`environmental_pollution`) | DENR-EMB | — |

---

## §2 National agency directory

| Agency (code) | E-mail | Hotline | Dial | SMS | Portal | Portal name | Social (stored only) |
|---|---|---|---|---|---|---|---|
| Department of Public Works and Highways (`DPWH`) | `citizens_feedback@dpwh.gov.ph` | 165-02 / (02) 5304-3000 | 16502 | 2920 | https://8888.gov.ph | 8888 Citizens' Complaint Portal | @DPWHph |
| Metropolitan Manila Development Authority (`MMDA`) | `email@mmda.gov.ph` | 136 / (02) 8882-4151 | 136 | 136 | https://8888.gov.ph | MMDA Action & 8888 Portal | @MMDA |
| City / Municipal Hall & Barangay (`LGU`) | `complaints@dilg.gov.ph` | Local city/municipal hotline / 8888 Citizens Hotline | 8888 | 8888 | https://8888.gov.ph | 8888 Citizens' Complaint Portal | @DILGPhilippines |
| Provincial Gov't & Engineering (`PROVINCE`) | `complaints@dilg.gov.ph` | 8888 Citizens Hotline / Provincial Capitol trunkline | 8888 | 8888 | https://8888.gov.ph | Provincial / 8888 Complaint Portal | @DILGPhilippines |
| DENR & Environmental Management Bureau (`DENR-EMB`) | `web@denr.gov.ph` | (02) 8929-6626 / 8888 | 8888 | 8888 | https://emb.gov.ph | DENR-EMB Pollution & Action Desk | @DENROfficial |
| Meralco / Electric Co-ops (`ELECTRIC`) | `customercare@meralco.com.ph` | Meralco: 16211 / Regional co-op or 8888 | 16211 | 2222 | https://online.meralco.com.ph | Electric Utility / 8888 Desk | @meralco |
| Water Utilities & Districts (`WATER`) | `customer.helpdesk@mayniladwater.com.ph` | Maynilad: 1626 / Manila Water: 1627 / Local water district | 1626 | 09988641446 | https://8888.gov.ph | Water Utility / 8888 Desk | @maynilad / @ManilaWaterCorp |
| DOTr & LTFRB (`DOTR`) | `actioncenter@dotr.gov.ph` | DOTr: 7890 / LTFRB: 1342 | 7890 | 09209640680 | https://dotr.gov.ph | DOTr Public Assistance Desk | @DOTrPH / @LTFRB_Official |
| Telcos (PLDT/Globe) & DICT (`TELCO`) | `consumer@ntc.gov.ph` | PLDT: 171 / Globe: 211 / DICT: 1326 | 1326 | 1326 | https://ntc.gov.ph | NTC Telecom Consumer Desk | @pldt / @enjoyglobe |
| BFP & Local Police (`BFP_PNP`) | `ofcbfp@gmail.com` | 911 / (02) 8426-0219 | 911 | 911 | https://8888.gov.ph | 911 / 8888 Public Safety Desk | @BFP_National |

> The `ELECTRIC` and `WATER` rows are the national defaults; for a pinned location the app replaces them with the matching regional utility in §3.

---

## §3 Regional utility overrides

`resolveRegionalAgencyInfo` swaps the national `ELECTRIC` / `WATER` row for the utility that serves the pinned location. Matching is by city / province / region name (or NCR coordinates for the metro concessionaires).

### 3a. Electricity — regional co-ops and utilities

| Utility (code) | Service areas matched | E-mail | Hotline | Dial | Portal | Social (stored only) |
|---|---|---|---|---|---|---|
| Benguet Electric Cooperative (`BENECO`) | Baguio, Benguet, La Trinidad, Itogon, Tuba | `customercare@beneco.com.ph` | (074) 619-1400 / 0917-823-6326 | 0746191400 | https://www.beneco.com.ph | @beneco_inc |
| Visayan Electric (`VECO`) | Cebu City, Mandaue, Talisay, Minglanilla, Consolacion, Liloan, Naga (Cebu), San Fernando (Cebu) | `info@visayanelectric.com` | (032) 230-8326 | 0322308326 | https://www.visayanelectric.com | @visayanelectric |
| Mactan Electric (`MECO`) | Lapu-Lapu, Mactan, Cordova | — | (032) 340-3330 | 0323403330 | — | @mactanelectric |
| Cebu Electric Cooperative (`CEBECO`) | Cebu (province), Toledo, Bogo, Carcar, Danao | — | (032) 488-9004 / 8888 | 8888 | — | — |
| Davao Light and Power (`DLPC`) | Davao City, Davao del Sur, Panabo, Tagum, Davao del Norte | `davaolight@aboitiz.com` | (082) 229-3572 | 0822293572 | https://www.davaolight.com | @DavaoLight |
| MORE Power (`MORE POWER`) | Iloilo City | — | (033) 327-2000 | 0333272000 | — | @MOREPowerIloilo |
| Iloilo Electric Cooperative (`ILECO`) | Iloilo (province), Passi, Oton, Pavia, Santa Barbara | — | (033) 333-1122 / 8888 | 8888 | — | — |
| Angeles Electric (`AEC`) | Angeles, Clark | — | (045) 888-2888 | 0458882888 | — | — |
| San Fernando / Pampanga co-ops (`SFELAPCO / PELCO`) | San Fernando, Pampanga | — | (045) 961-2711 / 8888 | 0459612711 | — | — |
| Batangas Electric Cooperative (`BATELEC`) | Batangas, Lipa, Tanauan, Nasugbu, Balayan | — | (043) 756-1025 / 8888 | 8888 | — | — |
| Camarines Sur Electric Cooperative (`CASURECO`) | Naga, Camarines Sur, Pili, Iriga | — | (054) 473-2000 / 8888 | 8888 | — | — |
| Albay Electric Cooperative (`ALECO`) | Legazpi, Albay, Tabaco, Ligao | — | (052) 480-0816 / 8888 | 8888 | — | — |
| Cagayan Electric / MORESCO (`CEPALCO / MORESCO`) | Cagayan de Oro, Misamis Oriental | — | (088) 856-5677 | 0888565677 | — | — |
| Negros Power / NOCECO (`NEPC / NOCECO`) | Bacolod, Negros Occidental | — | (034) 435-3640 / 8888 | 8888 | — | — |
| Zamboanga City Electric Cooperative (`ZAMCELCO`) | Zamboanga | — | (062) 991-2117 / 8888 | 8888 | — | — |
| South Cotabato Electric Cooperative (`SOCOTECO`) | General Santos, Koronadal, South Cotabato | — | (083) 552-3330 / 8888 | 8888 | — | — |
| Leyte Electric Cooperative (`LEYECO`) | Tacloban, Leyte, Ormoc | — | (053) 832-0800 / 8888 | 8888 | — | — |
| Palawan Electric Cooperative (`PALECO`) | Puerto Princesa, Palawan | — | (048) 433-2001 / 8888 | 8888 | — | — |
| Dagupan Electric / PANELCO (`DECORP / PANELCO`) | Dagupan, Pangasinan, Urdaneta, Alaminos | — | (075) 522-2700 / 8888 | 8888 | — | — |
| La Union Electric Cooperative (`LUELCO`) | La Union, San Fernando (La Union) | — | (072) 607-1208 / 8888 | 8888 | — | — |
| Ilocos Norte Electric Cooperative (`INEC`) | Laoag, Ilocos Norte | — | (077) 772-1231 / 8888 | 8888 | — | — |
| Ilocos Sur Electric Cooperative (`ISECO`) | Vigan, Ilocos Sur | — | (077) 722-2244 / 8888 | 8888 | — | — |
| Cagayan Electric Cooperative (`CAGELCO`) | Tuguegarao, Cagayan | — | (078) 844-1662 / 8888 | 8888 | — | — |
| Isabela Electric Cooperative (`ISELCO`) | Santiago, Ilagan, Isabela | — | (078) 682-8122 / 8888 | 8888 | — | — |
| Tarlac Electric Cooperative (`TARELCO`) | Tarlac | — | (045) 982-0901 / 8888 | 8888 | — | — |
| Nueva Ecija Electric Cooperative (`NEECO / CELCOR`) | Cabanatuan, Nueva Ecija | — | (044) 463-1122 / 8888 | 8888 | — | — |
| Bohol Electric Cooperative / Bohol Light (`BOHECO / BLCI`) | Tagbilaran, Bohol | — | (038) 411-3144 / 8888 | 8888 | — | — |
| Agusan del Norte Electric Cooperative (`ANECO`) | Butuan, Agusan | — | (085) 342-1934 / 8888 | 8888 | — | — |

> A co-op row with no e-mail falls back to the `†` NEA address in §3c. When the pinned location is NCR or a Meralco service area (incl. parts of Rizal, Cavite, Laguna, Bulacan, Batangas, Quezon), the `MERALCO` row from §2 is used as-is.

### 3b. Water — concessionaires and local water districts

| Utility (code) | Service areas matched | E-mail | Hotline | Dial | Portal | Social (stored only) |
|---|---|---|---|---|---|---|
| Manila Water (`MANILA WATER`) | Makati, Pasig, Marikina, Mandaluyong, San Juan, Taguig, Pateros, Antipolo, Rizal, Cainta, Taytay, Binangonan, Angono | `customercare@manilawater.com` | 1627 | 1627 | https://www.manilawater.com | @ManilaWaterCorp |
| Maynilad (`MAYNILAD`) | Manila, Caloocan, Malabon, Navotas, Valenzuela, Pasay, Parañaque, Las Piñas, Muntinlupa, Bacoor, Imus, Kawit, Cavite | `customer.helpdesk@mayniladwater.com.ph` | 1626 | 1626 | https://www.mayniladwater.com.ph | @maynilad |
| Baguio Water District (`BAWADI`) | Baguio, Benguet | `customercare@bawadi.gov.ph` | (074) 442-3456 | 0744423456 | https://bawadi.gov.ph | @BaguioWater |
| Metro Cebu Water District (`MCWD`) | Cebu City, Mandaue, Lapu-Lapu, Talisay, Cebu | `customercare@mcwd.gov.ph` | (032) 254-8434 | 0322548434 | https://www.mcwd.gov.ph | @MCWD_Official |
| Davao City Water District (`DCWD`) | Davao City, Davao del Sur | `customercare@davao-water.gov.ph` | (082) 235-3293 | 0822353293 | https://www.davao-water.gov.ph | @davaowater |
| Metro Iloilo Water (`MIWD / MPIW`) | Iloilo | — | (033) 337-1111 | 0333371111 | — | — |
| Cagayan de Oro Water District (`COWD`) | Cagayan de Oro, Misamis Oriental | — | (088) 856-4347 | 0888564347 | — | — |
| Zamboanga City Water District (`ZCWD`) | Zamboanga | — | (062) 991-1556 | 0629911556 | — | — |
| Bacolod City Water District (`BACIWA`) | Bacolod, Negros Occidental | — | (034) 434-7063 | 0344347063 | — | — |
| San Fernando / Angeles water district (`WATER DISTRICT`) | San Fernando, Pampanga, Angeles | — | (045) 961-3148 / 8888 | 8888 | — | — |
| Laguna Water / local water district (`LAGUNA WATER`) | Laguna, Calamba, Santa Rosa, Biñan | — | (049) 502-8800 / 8888 | 8888 | — | — |
| Batangas / Metro Lipa water district (`WATER DISTRICT`) | Batangas, Lipa | — | (043) 723-1991 / 8888 | 8888 | — | — |

> A water district row with no e-mail falls back to the `†` op.gov.ph address in §3c. Metro concessionaire rules only apply inside NCR, Rizal or Cavite.

### 3c. Generic utility fallbacks `†`

| Tier | E-mail | Hotline | Dial | Portal | Portal name | Social (stored only) |
|---|---|---|---|---|---|---|
| Electric co-op with no named match (or a co-op row with no e-mail) | `complaints@nea.gov.ph` | 8888 Citizens Hotline / Local Electric Co-op | 8888 | https://8888.gov.ph | NEA / 8888 Citizens Complaint Portal | @NEAgovph |
| Water district with no named match | `complaints@lwua.gov.ph` | 8888 Citizens Hotline / Local Water District | 8888 | https://8888.gov.ph | LWUA / 8888 Citizens Complaint Portal | @LWUA_Official |
| Named water district with no e-mail | `8888@op.gov.ph` | 8888 Citizens Hotline | 8888 | https://8888.gov.ph | `<district code>` / 8888 Portal | @LWUA_Official |

> DPWH district offices, LGU & Barangay, Provincial LGU and DENR-EMB regional variants change only the office **name** (e.g. "DPWH `<province>` DEO"); the e-mail, hotline, SMS and portal stay the §2 row.
>
> **Inherited values:** where a §3a/§3b row shows `—`, the resolver fills the field — missing e-mail → the matching §3c mailbox; missing portal → `https://8888.gov.ph`; missing portal name → `<code> / 8888 Action Desk` (electric) or `<code> / 8888 Portal` (water); missing social → the §2 base handle (`@meralco` for electric, `@LWUA_Official` for water).

---

## §4 Automated dispatch — where a submitted report's e-mail lands

When automated agency dispatch is enabled on a deployment, submitting a report sends **one** initial e-mail for the report, and confirmation-milestone follow-ups go out only on new "I saw this too" votes (never on fix votes). Which inbox it goes to is decided once, by `resolveDispatchRecipient`, in this precedence order:

| Order | Tier | Who it can match | How the address is chosen |
|---|---|---|---|
| 1 | `city` | LGU & Barangay | Jurisdiction table row matching the report's city (PSGC `cityCode` or city name) |
| 2 | `province` | LGU & Barangay, Provincial LGU | Jurisdiction table row matching the report's province |
| 3 | `region` | LGU & Barangay, Provincial LGU, MMDA | Jurisdiction table row matching the report's region |
| 4 | `agency` | DPWH, DENR-EMB, DOTr & LTFRB, Telco & DICT, BFP & PNP (national scope); Meralco / Electric and Water utilities (utility scope) | The resolved agency or regional-utility e-mail from §2 / §3 |
| 5 | `default` | anything unresolved | The national fallback route below |

**Per-agency scope** — which tiers an agency's reports may match (`AGENCY_SCOPES`):

| Primary agency | Scopes it can match |
|---|---|
| LGU & Barangay | city, province, region |
| Provincial LGU | province, region |
| MMDA | region |
| DPWH | national |
| DENR-EMB | national |
| DOTr & LTFRB | national |
| Telco & DICT (NTC desk) | national |
| BFP & PNP | national |
| Meralco / Electric Co-op | utility |
| Water utility | utility |

**Default national route (tier 5):**

| Field | Address |
|---|---|
| To | `8888admin@malacanang.gov.ph` |
| Cc | `email@contactcenterngbayan.gov.ph` |
| Cc | `citizens_feedback@dpwh.gov.ph` |

Office recorded for the default tier: **8888 Citizens' Complaint Hotline / Office of the President**.

> **Current state:** the jurisdiction table (`DISPATCH_RECIPIENTS`) is generated from `data/agency-contacts.json` by `pnpm contacts:build` (only `status: "active"` registry entries are emitted) and has **0 rows** until the registry is seeded. The weekly `.github/workflows/agency-contacts.yml` refresh re-checks flagged, bounced, never-checked and >90-day entries and opens a review PR with any verified change. While the table is empty, no city / province / region row matches, so:
> - reports whose primary agency is **LGU & Barangay** or **Provincial LGU** fall through to the **default 8888 route** above;
> - **national and utility** agency reports use the resolved agency / utility e-mail from §2–§3;
> - **barangays are never mailed** — the city/municipality is the lowest tier.

---

## §5 Channels a citizen can open from the app

`AgencyContactActions` is the single component that exposes contacts; it renders on the report details sheet, the permalink page, the upload success view and the agency contact modal.

| Channel | What it opens | Driven by | Notes |
|---|---|---|---|
| Call | `tel:` dialer | `phoneCallNumber` (falls back to digits from `hotline`) | Primary button; label shows the first segment of the hotline |
| E-mail | `mailto:` with a pre-filled subject and formal complaint body (report ID, issue, location, severity, permalink, agency rationale) | `email` | Opens the citizen's own mail client — the app sends nothing unless automated dispatch is enabled (§4) |
| Text / SMS | `sms:` with a short pre-filled complaint body | `smsNumber` | Shown only when the agency has an SMS number |
| Portal | Opens the official complaint portal in a new tab | `complaintPortalUrl` / `portalName` | Shown only when the URL is `https://` |
| Copy brief | Copies the plain-text complaint to the clipboard | — | For Viber / Messenger / other chat channels |

---

## §6 What is deliberately not shown

- **Social handles** are stored per agency (`socialHandle`) but no component renders them; they are listed in §2–§3 only for completeness.
- **No per-barangay contact** exists in the data; the lowest automated tier is the city/municipality.
- **Agency rows without an e-mail** (many regional co-ops and water districts) expose hotline, SMS and portal only; an automated e-mail for an electric or water report still resolves to the generic utility fallback mailbox in §3c, so that route always has a recipient.



