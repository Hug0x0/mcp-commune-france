# mcp-commune-france

MCP server to decide where to live in France: home prices, rents, taxes, income, schools, health, crime, transport and risks for every commune.

## What you can ask

- "Can I move to Annecy with two children and a rent of 1,500 EUR?"
- "Compare Annecy, Chambéry and Lyon for a 70 m2 flat under 300,000 EUR."
- "What are the schools and doctors like in the 11th arrondissement of Paris?"

## Tools

| Tool | What it does |
|---|---|
| `commune_france_living_profile` | Prices, rents, taxes, income, facilities, schools, recorded crime, stations and risks of one commune |
| `commune_france_compare_communes` | 2 to 4 communes side by side, with the estimated cost of a home and a budget check |
| `commune_france_find_commune` | Find a commune by name, INSEE code or postal code |
| `commune_france_geocode_address`, `commune_france_address_profile` | From an address to its commune |
| `commune_france_list_department_communes`, `commune_france_profile` | Commune lists and identity |

The `move-to-commune` prompt guides the whole decision. No API key is needed. Each section gives its year and source, and a source that is down does not hide the others.

Limits: sale prices are not published for Bas-Rhin, Haut-Rhin, Moselle and Mayotte, and rents are not published for Mayotte. Prices and rents are typical values, not a valuation.

## Install

Requires Node.js 20+.

```bash
claude mcp add commune-france -- npx -y mcp-commune-france
```

From source:

```bash
npm install
npm run build
npm test
npm run dev
```

## Claude Desktop

```json
{
  "mcpServers": {
    "commune-france": {
      "command": "npx",
      "args": ["-y", "mcp-commune-france"]
    }
  }
}
```

## Sources

- geo.api.gouv.fr: https://geo.api.gouv.fr/
- data.gouv.fr API: https://doc.data.gouv.fr/api/reference/
- BAN: https://adresse.data.gouv.fr/
- INSEE official statistics: https://www.insee.fr/

- Property sales statistics (DVF, data.gouv.fr): https://www.data.gouv.fr/datasets/64998de5926530ebcecc7b15
- Rents: "Estimations ANIL, à partir des données du Groupe SeLoger et de leboncoin": https://www.data.gouv.fr/datasets/693aa2feed1bf4da603faa49
- Local tax rates (OFGL): https://data.ofgl.fr/explore/dataset/rei/
- INSEE income and facilities (Melodi API): https://api.insee.fr/melodi/
- Schools (Ministry of Education): https://data.education.gouv.fr/
- Recorded crime (SSMSI): https://www.data.gouv.fr/datasets/621df2954fa5a3b5a023e23c
- Stations (SNCF): https://ressources.data.sncf.com/explore/dataset/gares-de-voyageurs/
- Géorisques: https://www.georisques.gouv.fr/

## Publishing

See [docs/publishing.md](docs/publishing.md).

## Glama / Docker

The repo includes `Dockerfile` and `glama.json`.

Build steps:

```json
["npm install", "npm run build"]
```

CMD arguments:

```json
["node", "dist/index.js"]
```

## Safety

This MCP helps agents discover and summarize public sources. It is not an official authority. Verify decisions against the competent public service or original data producer.

## License

MIT
