import { describe, expect, it } from 'vitest';
import {
  communeFilter, countFacilities, districtCodes, homeCost, latestCrime, livingProfile, priceTrend, resolveCommune, type FetchJson,
} from '../src/living.js';

const reply = (handler: (url: string) => unknown): FetchJson => async <T>(url: string) => handler(url) as T;
const annecy = { nom: 'Annecy', code: '74010', population: 100_000, departement: { code: '74', nom: 'Haute-Savoie' } };

describe('resolveCommune', () => {
  it('falls back to the postal code when no commune has this INSEE code', async () => {
    const fetchJson = reply((url) => {
      if (url.includes('/communes/74000')) throw new Error('HTTP 404 while fetching');
      return [{ ...annecy, _score: 1 }];
    });
    const found = await resolveCommune('74000', fetchJson);
    expect(found.code).toBe('74010');
    expect(found).not.toHaveProperty('_score');
  });

  it('refuses to guess between communes with the same name', async () => {
    const fetchJson = reply(() => [{ nom: 'Saint-Denis', code: '97411' }, { nom: 'Saint-Denis', code: '93066' }]);
    await expect(resolveCommune('saint denis', fetchJson)).rejects.toThrow(/97411.*93066/);
  });

  it('refuses a vague name but lists the closest ones', async () => {
    const fetchJson = reply(() => [{ nom: 'Annecy', code: '74010' }, { nom: 'Annemasse', code: '74012' }]);
    await expect(resolveCommune('Anne', fetchJson)).rejects.toThrow(/Annecy \(74010\)/);
  });
});

describe('large cities', () => {
  it('covers every arrondissement', () => {
    expect(districtCodes('75056')).toHaveLength(20);
    expect(districtCodes('69123').at(-1)).toBe('69389');
    expect(districtCodes('13055').at(-1)).toBe('13216');
    expect(communeFilter('code', '75056')).toContain("startswith(code,'751')");
    expect(communeFilter('code', '74010')).toBe("code='74010'");
  });
});

describe('priceTrend', () => {
  const months = (sales: number, recent: number, older: number) => Array.from({ length: 24 }, (_, i) => ({
    annee_mois: `${i < 12 ? 2025 : 2024}-${String(12 - (i % 12)).padStart(2, '0')}`,
    nb_ventes_appartement: sales,
    moy_prix_m2_appartement: i < 12 ? recent : older,
  }));

  it('compares two full years', () => {
    expect(priceTrend(months(10, 1100, 1000), 'appartement')).toMatchObject({ change_percent_vs_previous_12_months: 10, sales: 120 });
  });

  it('stays silent when there are too few sales', () => {
    expect(priceTrend(months(1, 1100, 1000), 'appartement')).toBeNull();
    expect(priceTrend(months(10, 1100, 1000).slice(0, 12), 'appartement')).toBeNull();
  });
});

describe('latestCrime', () => {
  it('keeps the latest year and never shows a hidden figure as zero', () => {
    const rows = [
      { annee: 2024, indicateur: 'A', nombre: 9, taux_pour_mille: 9, est_diffuse: 'diff' },
      { annee: 2025, indicateur: 'A', nombre: 0, taux_pour_mille: 0, est_diffuse: 'diff' },
      { annee: 2025, indicateur: 'B', nombre: null, taux_pour_mille: null, est_diffuse: 'ndiff' },
    ];
    const { year, indicators } = latestCrime(rows, [{ annee: 2025, indicateur: 'A', taux_pour_mille: 1.234 }]);
    expect(year).toBe(2025);
    expect(indicators[0]).toMatchObject({ recorded: 0, department_rate_per_1000: 1.23 });
    expect(indicators[1]).toMatchObject({ recorded: null, rate_per_1000: null, not_published: true });
  });
});

describe('countFacilities', () => {
  it('adds up the codes of one label', () => {
    const facility = (code: string, value: number) => ({ dimensions: { FACILITY_TYPE: code }, measures: { OBS_VALUE_NIVEAU: { value } } });
    expect(countFacilities([facility('D502', 3), facility('D509', 4), facility('D265', 5)]))
      .toMatchObject({ nurseries: 7, general_practitioners: 5, pharmacies: 0 });
  });
});

describe('homeCost', () => {
  const sales = { commune: { apartment: { median_eur_per_m2: 5000 } } };
  it('checks a budget', () => {
    const profile = { sales, rents: { monthly_rent_charges_included: { apartment: { eur_per_m2: 20 } } } };
    expect(homeCost(profile, { home_type: 'apartment', surface_m2: 50, max_monthly_rent: 1000, max_purchase_price: 200_000 }))
      .toMatchObject({ monthly_rent_eur: 1000, purchase_price_eur: 250_000, rent_within_budget: true, purchase_within_budget: false });
    expect(homeCost(profile, { home_type: 'house', surface_m2: 50, max_purchase_price: 1 })).toMatchObject({ purchase_within_budget: null });
  });

  it('says when only some arrondissements fit', () => {
    const profile = { sales, rents: { monthly_rent_charges_included: { apartment: { lowest_district_eur_per_m2: 15, highest_district_eur_per_m2: 20 } } } };
    expect(homeCost(profile, { home_type: 'apartment', surface_m2: 50, max_monthly_rent: 800 }))
      .toMatchObject({ monthly_rent_eur: [750, 1000], rent_within_budget: 'in some arrondissements only' });
  });
});

describe('livingProfile', () => {
  it('keeps the other sections when one source is down', async () => {
    const fetchJson = reply((url) => {
      if (url.includes('georisques')) throw new Error('maintenance');
      return { total_count: 1, results: [{ nom: 'Annecy' }] };
    });
    const profile = await livingProfile(annecy, ['stations', 'risks'], fetchJson);
    expect(profile.stations).toMatchObject({ count: 1, names: ['Annecy'] });
    expect(profile.risks).toMatchObject({ unavailable: 'maintenance' });
  });
});
