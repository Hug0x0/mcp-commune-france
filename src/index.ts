#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { homeCost, livingProfile, resolveCommune, SECTION_NAMES, SOURCES } from './living.js';

/** Version from package.json, which npm always ships next to dist/. */
const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const REQUEST_TIMEOUT_MS = 45_000;

const CONFIG = {
  "name": "mcp-commune-france",
  "prefix": "commune_france",
  "description": "MCP server for living in French communes: housing prices, rents, taxes, income, schools, health, crime, transport, risks, plus commune and address lookup.",
  "sources": [
    {
      "title": "geo.api.gouv.fr",
      "url": "https://geo.api.gouv.fr/"
    },
    {
      "title": "data.gouv.fr API",
      "url": "https://doc.data.gouv.fr/api/reference/"
    },
    {
      "title": "BAN",
      "url": "https://adresse.data.gouv.fr/"
    },
    {
      "title": "INSEE official statistics",
      "url": "https://www.insee.fr/"
    },
    { "title": "Property sales statistics (DVF)", "url": SOURCES.sales },
    { "title": "Rent map (ANIL)", "url": SOURCES.rents },
    { "title": "Local taxes (OFGL)", "url": SOURCES.taxes },
    { "title": "INSEE income", "url": SOURCES.income },
    { "title": "INSEE facilities", "url": SOURCES.facilities },
    { "title": "National education directory", "url": SOURCES.schools },
    { "title": "Recorded crime (SSMSI)", "url": SOURCES.safety },
    { "title": "SNCF stations", "url": SOURCES.stations },
    { "title": "Géorisques", "url": SOURCES.risks }
  ]
} as const;

interface ToolResult {
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

function jsonResult(data: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
  };
}

function errorResult(message: string): ToolResult {
  const data = { error: message };
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
    isError: true,
  };
}

function textFromHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchJson<T>(url: string, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      Accept: 'application/json,*/*',
      'User-Agent': `${CONFIG.name}/${VERSION} (+https://github.com/Hug0x0/${CONFIG.name})`,
    },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} while fetching ${url}`);
  }
  const body = await response.text();
  try {
    return JSON.parse(body) as T;
  } catch {
    // Some providers answer 200 with an HTML page during maintenance.
    throw new Error(`${new URL(url).hostname} did not return JSON; the service may be under maintenance. Try again later.`);
  }
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      Accept: 'text/html,text/plain,application/xml,*/*',
      'User-Agent': `${CONFIG.name}/${VERSION} (+https://github.com/Hug0x0/${CONFIG.name})`,
    },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} while fetching ${url}`);
  }
  return response.text();
}

function dataGouvDatasetSummary(dataset: Record<string, unknown>) {
  return {
    id: dataset.id,
    slug: dataset.slug,
    title: dataset.title,
    page: dataset.page,
    organization: dataset.organization && typeof dataset.organization === 'object'
      ? (dataset.organization as Record<string, unknown>).name
      : undefined,
    resources_count: Array.isArray(dataset.resources) ? dataset.resources.length : undefined,
  };
}

async function searchDataGouv(query: string, pageSize: number) {
  const url = new URL('https://www.data.gouv.fr/api/1/datasets/');
  url.searchParams.set('q', query);
  url.searchParams.set('page_size', String(pageSize));
  const data = await fetchJson<{ data?: Array<Record<string, unknown>>; total?: number }>(url.toString());
  return {
    query,
    total: data.total,
    datasets: (data.data ?? []).map(dataGouvDatasetSummary),
  };
}

function normalizePortalUrl(portalUrl: string): string {
  return portalUrl.replace(/\/$/, '');
}

async function odsRecords(portalUrl: string, dataset: string, params: Record<string, string | number | undefined>) {
  const url = new URL(`${normalizePortalUrl(portalUrl)}/api/explore/v2.1/catalog/datasets/${encodeURIComponent(dataset)}/records`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
  }
  return fetchJson<Record<string, unknown>>(url.toString());
}

const server = new McpServer({ name: CONFIG.name, version: VERSION });

server.tool(
  `${CONFIG.prefix}_get_sources`,
  'List curated sources used by this MCP.',
  {},
  async () => jsonResult({ server: CONFIG.name, description: CONFIG.description, sources: CONFIG.sources })
);

server.tool(
  `${CONFIG.prefix}_fetch_source_excerpt`,
  'Fetch a short text excerpt from a curated source by index or title keyword.',
  {
    source_key: z.string().describe('Source index, title keyword, or URL fragment.'),
    max_chars: z.number().int().min(200).max(4000).default(1200),
  },
  async ({ source_key, max_chars }) => {
    const normalized = source_key.toLowerCase();
    const source = CONFIG.sources.find((item, index) =>
      String(index + 1) === normalized ||
      item.title.toLowerCase().includes(normalized) ||
      item.url.toLowerCase().includes(normalized)
    );
    if (!source) return errorResult(`Unknown source: ${source_key}`);
    try {
      const text = await fetchText(source.url);
      return jsonResult({ source, excerpt: textFromHtml(text).slice(0, max_chars) });
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : 'Failed to fetch source excerpt');
    }
  }
);


server.tool('commune_france_find_commune', 'Resolve French communes by name, INSEE code, or postal code using geo.api.gouv.fr.', {
  query: z.string(),
  limit: z.number().int().min(1).max(20).default(10),
}, async ({ query, limit }) => {
  try {
    const url = new URL('https://geo.api.gouv.fr/communes');
    url.searchParams.set('fields', 'nom,code,codesPostaux,departement,region,population,centre');
    url.searchParams.set('format', 'json');
    let data: Array<Record<string, unknown>>;
    if (/^(\d{5}|2[abAB]\d{3})$/.test(query)) {
      // Five digits can be an INSEE code, a postal code, or both.
      const search = (key: string) => {
        const byKey = new URL(url);
        byKey.searchParams.set(key, query.toUpperCase());
        return fetchJson<Array<Record<string, unknown>>>(byKey.toString());
      };
      const found = (await Promise.all([search('code'), search('codePostal')])).flat();
      data = [...new Map(found.map((commune) => [commune.code, commune])).values()].slice(0, limit);
    } else {
      url.searchParams.set('nom', query);
      url.searchParams.set('boost', 'population');
      url.searchParams.set('limit', String(limit));
      data = await fetchJson<Array<Record<string, unknown>>>(url.toString());
    }
    return jsonResult({ query, communes: data });
  } catch (error) { return errorResult(error instanceof Error ? error.message : 'Failed to resolve commune'); }
});

server.tool('commune_france_list_department_communes', 'List communes in a French department using geo.api.gouv.fr.', {
  department_code: z.string().describe('Department code, e.g. 75, 13, 974.'),
}, async ({ department_code }) => {
  try { return jsonResult({ department_code, communes: await fetchJson<Array<Record<string, unknown>>>(`https://geo.api.gouv.fr/departements/${department_code}/communes?fields=nom,code,codesPostaux,population,centre&format=json`) }); }
  catch (error) { return errorResult(error instanceof Error ? error.message : 'Failed to list department communes'); }
});

server.tool('commune_france_profile', 'Build a source-oriented commune profile with geo identity and suggested public-data queries.', {
  code_insee: z.string().regex(/^\d{5}$/),
}, async ({ code_insee }) => {
  try {
    const commune = await fetchJson<Record<string, unknown>>(`https://geo.api.gouv.fr/communes/${code_insee}?fields=nom,code,codesPostaux,departement,region,population,centre&format=json`);
    return jsonResult({ commune, suggested_queries: [`population ${commune.nom}`, `écoles ${commune.nom}`, `risques ${commune.nom}`, `SIRENE ${commune.nom}`, `marchés publics ${commune.nom}`] });
  } catch (error) { return errorResult(error instanceof Error ? error.message : 'Failed to build commune profile'); }
});

server.tool('commune_france_geocode_address', 'Geocode a French address with the Base Adresse Nationale API and return commune identifiers when available.', {
  address: z.string().describe('Address query, e.g. "20 avenue de Ségur Paris" or "rue de Paris Saint-Denis".'),
  limit: z.number().int().min(1).max(10).default(5),
}, async ({ address, limit }) => {
  try {
    const url = new URL('https://api-adresse.data.gouv.fr/search/');
    url.searchParams.set('q', address);
    url.searchParams.set('limit', String(limit));
    const data = await fetchJson<{ features?: Array<Record<string, unknown>> }>(url.toString());
    return jsonResult({
      address,
      source: url.toString(),
      matches: (data.features ?? []).map((feature) => {
        const properties = feature.properties && typeof feature.properties === 'object'
          ? feature.properties as Record<string, unknown>
          : {};
        return {
          label: properties.label,
          score: properties.score,
          type: properties.type,
          name: properties.name,
          postcode: properties.postcode,
          city: properties.city,
          citycode: properties.citycode,
          context: properties.context,
          geometry: feature.geometry,
        };
      }),
    });
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : 'Failed to geocode address');
  }
});

server.tool('commune_france_address_profile', 'Resolve an address to its most likely commune, then return the geo.api commune profile and suggested public-data queries.', {
  address: z.string().describe('Address or place query.'),
}, async ({ address }) => {
  try {
    const geocodeUrl = new URL('https://api-adresse.data.gouv.fr/search/');
    geocodeUrl.searchParams.set('q', address);
    geocodeUrl.searchParams.set('limit', '1');
    const geocode = await fetchJson<{ features?: Array<Record<string, unknown>> }>(geocodeUrl.toString());
    const first = geocode.features?.[0];
    const properties = first?.properties && typeof first.properties === 'object'
      ? first.properties as Record<string, unknown>
      : undefined;
    const citycode = properties?.citycode;
    if (typeof citycode !== 'string') {
      return errorResult('Address could not be resolved to a commune code');
    }

    const commune = await fetchJson<Record<string, unknown>>(`https://geo.api.gouv.fr/communes/${citycode}?fields=nom,code,codesPostaux,departement,region,population,centre&format=json`);
    return jsonResult({
      address,
      geocode_match: {
        label: properties?.label,
        score: properties?.score,
        geometry: first?.geometry,
      },
      commune,
      suggested_queries: [`population ${commune.nom}`, `écoles ${commune.nom}`, `risques ${commune.nom}`, `SIRENE ${commune.nom}`, `marchés publics ${commune.nom}`],
    });
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : 'Failed to build address profile');
  }
});

server.tool('commune_france_living_profile', 'What it is like to live in one French commune: sale prices, rents, local taxes, income, facilities (doctors, nurseries, shops), schools, recorded crime, train stations and natural risks, each with its year, source and a national or department benchmark when available.', {
  commune: z.string().describe('Commune name, INSEE code or postal code, e.g. "Annecy", "74010". Paris, Lyon and Marseille arrondissements also work, e.g. "75111".'),
  sections: z.array(z.enum(SECTION_NAMES)).min(1).optional().describe('Limit the answer to these sections. Default: all.'),
}, async ({ commune, sections }) => {
  try {
    const found = await resolveCommune(commune, fetchJson);
    return jsonResult(await livingProfile(found, sections ?? SECTION_NAMES, fetchJson));
  } catch (error) { return errorResult(error instanceof Error ? error.message : 'Failed to build living profile'); }
});

server.tool('commune_france_compare_communes', 'Compare 2 to 4 French communes before moving: prices, rents, taxes, income, facilities, crime and stations side by side, with the estimated cost of a home of a given size and whether it fits a budget.', {
  communes: z.array(z.string()).min(2).max(4).describe('Commune names, INSEE codes or postal codes.'),
  home_type: z.enum(['apartment', 'house']).default('apartment'),
  surface_m2: z.number().min(9).max(500).optional().describe('Home size, used to estimate rent and price.'),
  max_monthly_rent: z.number().positive().optional().describe('Rent budget in euros per month, charges included.'),
  max_purchase_price: z.number().positive().optional().describe('Purchase budget in euros.'),
}, async ({ communes, ...needs }) => {
  try {
    if (needs.surface_m2 === undefined && (needs.max_monthly_rent !== undefined || needs.max_purchase_price !== undefined)) {
      return errorResult('Give surface_m2 to check a budget.');
    }
    const found = await Promise.all(communes.map((name) => resolveCommune(name, fetchJson)));
    const profiles = await Promise.all(found.map((commune) =>
      livingProfile(commune, ['sales', 'rents', 'taxes', 'income', 'facilities', 'safety', 'stations'], fetchJson)));
    return jsonResult({
      communes: profiles.map((profile) => ({ estimated_home_cost: homeCost(profile, needs), ...profile })),
      note: 'Estimates use typical prices per square metre: a real home can cost much more or less. Use commune_france_living_profile for schools and risks.',
    });
  } catch (error) { return errorResult(error instanceof Error ? error.message : 'Failed to compare communes'); }
});

server.prompt('move-to-commune', 'Decide whether a French commune suits a household.', {
  commune: z.string().describe('Commune name or INSEE code.'),
  household: z.string().optional().describe('Household and needs, e.g. "couple, 2 children, 1500 EUR rent, no car".'),
}, ({ commune, household }) => ({
  messages: [{
    role: 'user' as const,
    content: {
      type: 'text' as const,
      text: `Help me decide whether to move to ${commune}.${household ? ` My situation: ${household}.` : ' Ask me about my household and budget first.'}
Call commune_france_living_profile, then compare with one or two nearby alternatives using commune_france_compare_communes.
Give the budget first, then schools, health, transport, safety and risks. State the year of each figure, say what is missing, and end with what to check on site.`,
    },
  }],
}));


async function main(): Promise<void> {
  await server.connect(new StdioServerTransport());
  console.error(`${CONFIG.name} running on stdio`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
