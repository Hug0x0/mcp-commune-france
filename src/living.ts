/** Living conditions of a commune, assembled from official commune-level open data. */

export type FetchJson = <T>(url: string, timeoutMs?: number) => Promise<T>;
type Row = Record<string, unknown>;

const TABULAR = 'https://tabular-api.data.gouv.fr/api/resources';
const EDUCATION = 'https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets';
const MELODI = 'https://api.insee.fr/melodi/data';
const SECTION_TIMEOUT_MS = 20_000;

const RESOURCES = {
  salesTotal: '851d342f-9c96-41c1-924a-11a7a7aae8a6',
  salesMonthly: '03fba98d-885b-43c0-8986-d299cabc29da',
  crimeCommune: '44ef4323-1097-48d5-8719-3c544b55d294',
  crimeDepartment: '2b27a675-e3bf-41ef-a852-5fb9ab483967',
  rents: {
    apartment: '55b34088-0964-415f-9df7-d87dd98a09be',
    apartment_1_2_rooms: '14a1fe11-b2d1-49b3-9f6b-83d12df9482c',
    apartment_3_rooms_or_more: '5e3b28a4-cf56-43a3-ae79-43cceeb27f8c',
    house: '129f764d-b613-44e4-952c-5ff50a8c9b73',
  },
} as const;

export const SOURCES = {
  sales: 'https://www.data.gouv.fr/datasets/64998de5926530ebcecc7b15',
  rents: 'https://www.data.gouv.fr/datasets/693aa2feed1bf4da603faa49',
  taxes: 'https://data.ofgl.fr/explore/dataset/rei/',
  income: 'https://api.insee.fr/melodi/catalog/DS_FILOSOFI_CC',
  facilities: 'https://api.insee.fr/melodi/catalog/DS_BPE',
  schools: 'https://data.education.gouv.fr/explore/dataset/fr-en-annuaire-education/',
  safety: 'https://www.data.gouv.fr/datasets/621df2954fa5a3b5a023e23c',
  stations: 'https://ressources.data.sncf.com/explore/dataset/gares-de-voyageurs/',
  risks: 'https://www.georisques.gouv.fr/',
} as const;

/** INSEE facility codes (DS_BPE, 2025 edition). A label may add up several codes. */
export const FACILITIES: Record<string, readonly string[]> = {
  general_practitioners: ['D265'],
  dentists: ['D277'],
  paediatricians: ['D272'],
  pharmacies: ['D307'],
  emergency_departments: ['D106'],
  nurseries: ['D502', 'D509'],
  supermarkets: ['B104', 'B105'],
  bakeries: ['B207'],
  post_offices_and_relays: ['A206', 'A207', 'A208'],
  libraries: ['F307'],
  cinemas: ['F303'],
  swimming_pools: ['F101'],
  sports_halls: ['F121'],
};

export interface Commune {
  nom: string;
  code: string;
  codesPostaux?: string[];
  population?: number;
  departement?: { code: string; nom: string };
  region?: { code: string; nom: string };
}

/** Paris, Lyon and Marseille: several sources only publish their arrondissements. */
const DISTRICTS: Record<string, { prefix: string; count: number; first: number }> = {
  '75056': { prefix: '751', first: 75101, count: 20 },
  '69123': { prefix: '6938', first: 69381, count: 9 },
  '13055': { prefix: '132', first: 13201, count: 16 },
};

export function districtCodes(code: string): string[] {
  const city = DISTRICTS[code];
  return city ? Array.from({ length: city.count }, (_, i) => String(city.first + i)) : [];
}

/** Opendatasoft filter matching a commune, or every arrondissement of a large city. */
export function communeFilter(field: string, code: string): string {
  const city = DISTRICTS[code];
  return city ? `(${field}='${code}' or startswith(${field},'${city.prefix}'))` : `${field}='${code}'`;
}

function cityCode(code: string): string {
  return Object.keys(DISTRICTS).find((city) => districtCodes(city).includes(code)) ?? code;
}

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const round = (value: number | null, digits = 0): number | null =>
  value === null ? null : Number(value.toFixed(digits));
const message = (error: unknown) => (error instanceof Error ? error.message : 'Unavailable');

function tabular(resource: string, params: Record<string, string | number>): string {
  const url = new URL(`${TABULAR}/${resource}/data/`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  return url.toString();
}

function ods(base: string, dataset: string, params: Record<string, string | number>): string {
  const url = new URL(`${base}/${dataset}/records`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  return url.toString();
}

const COMMUNE_FIELDS = 'nom,code,codesPostaux,population,departement,region';

export async function resolveCommune(query: string, fetchJson: FetchJson): Promise<Commune> {
  const { nom, code, codesPostaux, population, departement, region } = await findCommune(query, fetchJson);
  return { nom, code, codesPostaux, population, departement, region };
}

async function findCommune(query: string, fetchJson: FetchJson): Promise<Commune> {
  const text = query.trim();
  const byCode = /^(\d{5}|2[abAB]\d{3})$/.test(text);
  if (byCode) {
    try {
      return await fetchJson<Commune>(`https://geo.api.gouv.fr/communes/${text.toUpperCase()}?fields=${COMMUNE_FIELDS}`);
    } catch (error) {
      if (!/HTTP 404/.test(message(error))) throw error;
    }
    const matches = await fetchJson<Commune[]>(`https://geo.api.gouv.fr/communes?codePostal=${text}&fields=${COMMUNE_FIELDS}`);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw new Error(`Postal code ${text} covers several communes. Use one INSEE code: ${matches.map((m) => `${m.nom} (${m.code})`).join(', ')}`);
    }
    throw new Error(`No commune found for code ${text}`);
  }
  const url = new URL('https://geo.api.gouv.fr/communes');
  url.searchParams.set('nom', text);
  url.searchParams.set('boost', 'population');
  url.searchParams.set('limit', '10');
  url.searchParams.set('fields', COMMUNE_FIELDS);
  const matches = await fetchJson<Commune[]>(url.toString());
  if (!matches.length) throw new Error(`No commune found for "${text}"`);
  const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const exact = matches.filter((m) => plain(m.nom) === plain(text));
  if (exact.length > 1) {
    throw new Error(`Several communes are called "${text}". Use one INSEE code: ${exact.map((m) => `${m.nom} (${m.code}, ${m.departement?.nom})`).join(', ')}`);
  }
  if (exact.length === 1) return exact[0];
  if (matches.length === 1) return matches[0];
  throw new Error(`No commune is called exactly "${text}". Closest: ${matches.slice(0, 5).map((m) => `${m.nom} (${m.code})`).join(', ')}`);
}

// --- Housing

function salesSummary(row: Row | undefined) {
  if (!row) return null;
  const of = (kind: string) => ({
    median_eur_per_m2: num(row[`med_prix_m2_whole_${kind}`]),
    sales: num(row[`nb_ventes_whole_${kind}`]),
  });
  return { apartment: of('appartement'), house: of('maison') };
}

/** Mean price of the last 12 published months against the 12 before, weighted by sales. */
export function priceTrend(rows: Row[], kind: 'appartement' | 'maison') {
  const months = rows
    .filter((r) => typeof r.annee_mois === 'string')
    .sort((a, b) => String(b.annee_mois).localeCompare(String(a.annee_mois)));
  const mean = (part: Row[]) => {
    let sales = 0;
    let total = 0;
    for (const r of part) {
      const n = num(r[`nb_ventes_${kind}`]);
      const price = num(r[`moy_prix_m2_${kind}`]);
      if (n && price) { sales += n; total += n * price; }
    }
    return { sales, price: sales ? total / sales : null };
  };
  if (months.length < 24) return null;
  const last = mean(months.slice(0, 12));
  const before = mean(months.slice(12, 24));
  // A handful of sales says nothing about a trend.
  if (last.sales < 20 || before.sales < 20 || !last.price || !before.price) return null;
  return {
    period: `${months[11].annee_mois} to ${months[0].annee_mois}`,
    mean_eur_per_m2: round(last.price),
    change_percent_vs_previous_12_months: round((last.price / before.price - 1) * 100, 1),
    sales: last.sales,
  };
}

let nationalSales: Promise<Row | undefined> | undefined;

async function sales(commune: Commune, fetchJson: FetchJson) {
  const get = (params: Record<string, string | number>) =>
    fetchJson<{ data: Row[] }>(tabular(RESOURCES.salesTotal, params), SECTION_TIMEOUT_MS).then((r) => r.data[0]);
  if (!nationalSales) {
    nationalSales = get({ echelle_geo__exact: 'nation' });
    nationalSales.catch(() => { nationalSales = undefined; });
  }
  const department = commune.departement?.code;
  const [own, dep, nation, monthly] = await Promise.all([
    get({ code_geo__exact: commune.code, echelle_geo__exact: 'commune' }),
    department ? get({ code_geo__exact: department, echelle_geo__exact: 'departement' }) : undefined,
    nationalSales,
    fetchJson<{ data: Row[] }>(
      tabular(RESOURCES.salesMonthly, { code_geo__exact: commune.code, annee_mois__sort: 'desc', page_size: 24 }),
      SECTION_TIMEOUT_MS
    ),
  ]);
  const summary = salesSummary(own);
  const empty = !summary || (summary.apartment.sales === null && summary.house.sales === null);
  return {
    commune: empty ? null : summary,
    department: salesSummary(dep),
    france: salesSummary(nation),
    last_12_months: empty ? null : { apartment: priceTrend(monthly.data, 'appartement'), house: priceTrend(monthly.data, 'maison') },
    note: empty
      ? 'No sale prices published here. The national sales file excludes Bas-Rhin, Haut-Rhin, Moselle and Mayotte.'
      : 'Median over the five years of sales available; recent months are still being completed.',
    source: SOURCES.sales,
  };
}

async function rents(commune: Commune, fetchJson: FetchJson) {
  const districts = districtCodes(commune.code);
  const entries = await Promise.all(Object.entries(RESOURCES.rents).map(async ([kind, resource]) => {
    const filter: Record<string, string | number> = districts.length
      ? { INSEE_C__in: districts.join(','), page_size: 50 }
      : { INSEE_C__exact: commune.code };
    const { data } = await fetchJson<{ data: Row[] }>(tabular(resource, filter), SECTION_TIMEOUT_MS);
    const values = data.map((r) => num(r.loypredm2)).filter((v): v is number => v !== null).sort((a, b) => a - b);
    if (!values.length) return [kind, null] as const;
    if (districts.length) {
      return [kind, { lowest_district_eur_per_m2: round(values[0], 1), highest_district_eur_per_m2: round(values[values.length - 1], 1) }] as const;
    }
    const row = data[0];
    return [kind, {
      eur_per_m2: round(values[0], 1),
      likely_range: [round(num(row['lwr.IPm2']), 1), round(num(row['upr.IPm2']), 1)],
      listings_in_commune: num(row.nbobs_com),
      estimated_from: row.TYPPRED === 'commune' ? 'this commune' : 'this commune and similar neighbours',
    }] as const;
  }));
  return {
    year: 2025,
    monthly_rent_charges_included: Object.fromEntries(entries),
    note: 'Advertised rents for unfurnished homes, estimated by ANIL from SeLoger and leboncoin listings. Not published for Mayotte.',
    source: SOURCES.rents,
  };
}

const TAX_CODES: Record<string, string> = {
  E12VOTE: 'property_tax_commune_percent',
  E32VOTE: 'property_tax_intercommunality_percent',
  F22: 'household_waste_tax_percent',
  TXMAJOTHRS: 'second_home_tax_surcharge_percent',
};

async function taxes(commune: Commune, fetchJson: FetchJson) {
  const { results } = await fetchJson<{ results: Row[] }>(
    ods('https://data.ofgl.fr/api/explore/v2.1/catalog/datasets', 'rei', {
      select: 'annee,var,valeur',
      where: `idcom='${cityCode(commune.code)}' and var in (${Object.keys(TAX_CODES).map((c) => `'${c}'`).join(',')})`,
      order_by: 'annee desc',
      limit: 20,
    }),
    SECTION_TIMEOUT_MS
  );
  const year = results[0]?.annee;
  const rates: Record<string, number | null> = {};
  for (const r of results) if (r.annee === year) rates[TAX_CODES[String(r.var)]] = num(r.valeur);
  return {
    year: year ?? null,
    rates,
    note: 'Rates apply to the cadastral rental value, not to the price. Main homes no longer pay the housing tax.',
    source: SOURCES.taxes,
  };
}

// --- People and services

interface Observation {
  dimensions: Record<string, string>;
  measures: Record<string, { value?: number | null }>;
}
const observed = (o: Observation) => num(Object.values(o.measures)[0]?.value);

function melodiGeo(code: string): string {
  return `${cityCode(code) === code ? 'COM' : 'ARM'}-${code}`;
}

let nationalIncome: Promise<Observation[]> | undefined;

async function income(commune: Commune, fetchJson: FetchJson) {
  const get = (geo: string) => fetchJson<{ observations: Observation[] }>(
    `${MELODI}/DS_FILOSOFI_CC?GEO=${geo}&maxResult=100`, SECTION_TIMEOUT_MS
  ).then((r) => r.observations ?? []);
  if (!nationalIncome) {
    nationalIncome = get('FRANCE-FM');
    nationalIncome.catch(() => { nationalIncome = undefined; });
  }
  const [own, france] = await Promise.all([get(melodiGeo(commune.code)), nationalIncome]);
  const pick = (list: Observation[], measure: string) => {
    const found = list.find((o) => o.dimensions.FILOSOFI_MEASURE === measure);
    return found ? observed(found) : null;
  };
  return {
    year: own[0]?.dimensions.TIME_PERIOD ?? null,
    median_living_standard_eur_per_year: { commune: pick(own, 'MED_SL'), metropolitan_france: pick(france, 'MED_SL') },
    poverty_rate_percent: { commune: pick(own, 'PR_MD60'), metropolitan_france: pick(france, 'PR_MD60') },
    note: 'After tax and benefits, per consumption unit. INSEE hides values for small communes (null).',
    source: SOURCES.income,
  };
}

export function countFacilities(list: Observation[]): Record<string, number> {
  const byCode = new Map<string, number>();
  for (const o of list) byCode.set(o.dimensions.FACILITY_TYPE, observed(o) ?? 0);
  return Object.fromEntries(Object.entries(FACILITIES).map(([label, codes]) =>
    [label, codes.reduce((sum, code) => sum + (byCode.get(code) ?? 0), 0)]));
}

async function facilities(commune: Commune, fetchJson: FetchJson) {
  const { observations } = await fetchJson<{ observations?: Observation[] }>(
    `${MELODI}/DS_BPE?GEO=${melodiGeo(commune.code)}&maxResult=1000`, SECTION_TIMEOUT_MS
  );
  if (!observations?.length) return { counts: null, note: 'INSEE lists no facility for this commune.', source: SOURCES.facilities };
  const counts = countFacilities(observations);
  return {
    year: observations[0].dimensions.TIME_PERIOD,
    counts,
    general_practitioners_per_10000_residents: commune.population
      ? round((counts.general_practitioners / commune.population) * 10_000, 1)
      : null,
    note: 'Counts inside the commune only; it does not say whether doctors accept new patients.',
    source: SOURCES.facilities,
  };
}

const IPS_DATASETS = [
  ['primary', 'fr-en-ips-ecoles-ap2022', 'ips'],
  ['collège', 'fr-en-ips-colleges-ap2023', 'ips'],
  ['lycée', 'fr-en-ips-lycees-ap2023', 'ips_etab'],
] as const;

async function schools(commune: Commune, fetchJson: FetchJson) {
  const directory = fetchJson<{ results: Row[] }>(ods(EDUCATION, 'fr-en-annuaire-education', {
    select: 'type_etablissement,statut_public_prive,count(*) as n',
    where: `${communeFilter('code_commune', commune.code)} and etat='OUVERT' and type_etablissement in ('Ecole','Collège','Lycée')`,
    group_by: 'type_etablissement,statut_public_prive',
    limit: 50,
  }), SECTION_TIMEOUT_MS);
  const index = DISTRICTS[commune.code]
    ? Promise.resolve(null)
    : Promise.all(IPS_DATASETS.map(async ([level, dataset, field]) => {
      const { results } = await fetchJson<{ results: Row[] }>(ods(EDUCATION, dataset, {
        where: communeFilter('code_insee_de_la_commune', commune.code), order_by: 'rentree_scolaire desc', limit: 100,
      }), SECTION_TIMEOUT_MS);
      const year = results[0]?.rentree_scolaire;
      return {
        level,
        school_year: year ?? null,
        national_average: num(results[0]?.ips_national ?? results[0]?.ips_national_etab),
        schools: results.filter((r) => r.rentree_scolaire === year)
          .map((r) => ({ name: r.nom_de_l_etablissement, sector: r.secteur, social_index: num(r[field]) }))
          .sort((a, b) => (b.social_index ?? 0) - (a.social_index ?? 0)),
      };
    }));
  const [open, social] = await Promise.all([directory, index]);
  return {
    open_schools: open.results.map((r) => ({ type: r.type_etablissement, sector: r.statut_public_prive, count: r.n })),
    social_position_index: social,
    note: social
      ? 'The index (IPS) describes the social background of pupils. It does not measure teaching quality.'
      : 'Ask for one arrondissement to get the index school by school.',
    source: SOURCES.schools,
  };
}

// --- Safety, transport and risks

export function latestCrime(rows: Row[], department: Row[]) {
  const year = Math.max(...rows.map((r) => num(r.annee) ?? 0));
  return {
    year,
    indicators: rows.filter((r) => num(r.annee) === year).map((r) => {
      const published = r.est_diffuse === 'diff';
      const reference = department.find((d) => d.indicateur === r.indicateur && num(d.annee) === year);
      return {
        indicator: r.indicateur,
        recorded: published ? num(r.nombre) : null,
        rate_per_1000: published ? round(num(r.taux_pour_mille), 2) : null,
        department_rate_per_1000: reference ? round(num(reference.taux_pour_mille), 2) : null,
        ...(published ? {} : { not_published: true }),
      };
    }),
  };
}

async function safety(commune: Commune, fetchJson: FetchJson) {
  const get = (resource: string, params: Record<string, string>) => fetchJson<{ data: Row[] }>(
    tabular(resource, { ...params, annee__sort: 'desc', page_size: 40 }), SECTION_TIMEOUT_MS
  ).then((r) => r.data);
  const [own, dep] = await Promise.all([
    get(RESOURCES.crimeCommune, { CODGEO_2026__exact: commune.code }),
    commune.departement ? get(RESOURCES.crimeDepartment, { Code_departement__exact: commune.departement.code }) : [],
  ]);
  if (!own.length) return { indicators: null, note: 'No figures published for this commune.', source: SOURCES.safety };
  return {
    ...latestCrime(own, dep),
    note: 'Offences recorded by police and gendarmerie, per 1,000 residents (homes for burglaries). Places with many visitors show higher rates. Low figures are not published.',
    source: SOURCES.safety,
  };
}

async function stations(commune: Commune, fetchJson: FetchJson) {
  const { total_count, results } = await fetchJson<{ total_count: number; results: Row[] }>(
    ods('https://ressources.data.sncf.com/api/explore/v2.1/catalog/datasets', 'gares-de-voyageurs', {
      select: 'nom', where: communeFilter('codeinsee', commune.code), order_by: 'nom', limit: 50,
    }), SECTION_TIMEOUT_MS
  );
  return { count: total_count, names: results.map((r) => r.nom), note: 'SNCF passenger stations inside the commune.', source: SOURCES.stations };
}

async function risks(commune: Commune, fetchJson: FetchJson) {
  const { data } = await fetchJson<{ data?: Array<{ risques_detail?: Array<{ libelle_risque_long?: string }> }> }>(
    `https://www.georisques.gouv.fr/api/v1/gaspar/risques?code_insee=${cityCode(commune.code)}`, 10_000
  );
  const names = (data ?? []).flatMap((d) => d.risques_detail ?? []).map((r) => r.libelle_risque_long).filter(Boolean);
  return { identified: [...new Set(names)], note: 'Risks known at commune level, not at a given address.', source: SOURCES.risks };
}

export const SECTIONS = { sales, rents, taxes, income, facilities, schools, safety, stations, risks };
export type Section = keyof typeof SECTIONS;
export const SECTION_NAMES = Object.keys(SECTIONS) as [Section, ...Section[]];

/** One failing source must not hide the others. */
export async function livingProfile(commune: Commune, sections: readonly Section[], fetchJson: FetchJson) {
  const entries = await Promise.all(sections.map(async (name) => {
    try {
      return [name, await SECTIONS[name](commune, fetchJson) as Row] as const;
    } catch (error) {
      return [name, { unavailable: message(error), source: SOURCES[name] } as Row] as const;
    }
  }));
  return { commune, ...Object.fromEntries(entries) } as { commune: Commune } & Partial<Record<Section, Row>>;
}

export interface HomeNeeds {
  home_type: 'apartment' | 'house';
  surface_m2?: number;
  max_monthly_rent?: number;
  max_purchase_price?: number;
}

/** Rough cost of a home of that size, from the commune's typical price per square metre. */
export function homeCost(profile: Partial<Record<Section, Row>>, needs: HomeNeeds) {
  const { surface_m2: surface } = needs;
  if (!surface) return null;
  const salesByType = profile.sales?.commune as Row | null | undefined;
  const price = num((salesByType?.[needs.home_type] as Row | undefined)?.median_eur_per_m2);
  const rentByType = profile.rents?.monthly_rent_charges_included as Row | undefined;
  const rent = rentByType?.[needs.home_type] as Row | null | undefined;
  const rentPerM2 = num(rent?.eur_per_m2);
  const low = num(rent?.lowest_district_eur_per_m2);
  const high = num(rent?.highest_district_eur_per_m2);
  const monthly = rentPerM2 !== null ? round(rentPerM2 * surface) : null;
  const purchase = price !== null ? round(price * surface) : null;
  const fitsRent = (budget: number) => {
    if (monthly !== null) return monthly <= budget;
    if (low === null || high === null) return null;
    if (high * surface <= budget) return true;
    return low * surface <= budget ? 'in some arrondissements only' : false;
  };
  return {
    home: `${needs.home_type}, ${surface} m2`,
    monthly_rent_eur: monthly ?? (low !== null && high !== null ? [round(low * surface), round(high * surface)] : null),
    purchase_price_eur: purchase,
    ...(needs.max_monthly_rent !== undefined && { rent_within_budget: fitsRent(needs.max_monthly_rent) }),
    ...(needs.max_purchase_price !== undefined && { purchase_within_budget: purchase === null ? null : purchase <= needs.max_purchase_price }),
  };
}
