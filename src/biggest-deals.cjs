'use strict';
const { responseJSON, regionCurrency, detectedCurrency, steamImage } = require('./providers.cjs');
const { saleInfo, parseSaleInfo } = require('./steam-library.cjs');
const { epicDeals, EPIC_PAGE } = require('./deals.cjs');
const { plainTitle } = require('./matching.cjs');
// "Больше скидка": every game on sale in one list, from the biggest discount down.
// Neither store can sort by the discount, so the list is put together here:
//   Steam: IStoreQueryService/Query gives all games with at least some discount, 1000 at
//          a time. It is asked for the biggest discounts first and for smaller ones only
//          when the list is read that far.
//   Epic:  the whole sale list, page by page.

const PAGE = 100;
const STEAM_COUNT = 1000;
const LEVELS = [90, 75, 50, 1];
const FRESH_MS = 600000;
const PARALLEL = 6;
// Steam shows adults-only games only to those who asked for them in their account.
const ADULT = new Set([3, 4]);

// job(0), job(1), … job(count - 1), a few at a time, each tried twice; results in order.
async function inParallel(count, job) {
  const out = Array(count);
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, count) }, async () => {
      while (index < count) {
        const i = index++;
        out[i] = await job(i).catch(() => job(i));
      }
    })
  );
  return out;
}

async function steamPage(fetcher, country, min, start) {
  const u = new URL('https://api.steampowered.com/IStoreQueryService/Query/v1/');
  u.search = new URLSearchParams({
    input_json: JSON.stringify({
      query_name: 'Nexus',
      context: { language: 'english', country_code: country, steam_realm: 1 },
      query: {
        start,
        count: STEAM_COUNT,
        sort: 10, // popular first: the order among equal discounts
        filters: {
          released_only: true,
          type_filters: { include_games: true },
          price_filters: { min_discount_percent: min },
        },
      },
      data_request: {},
    }),
  });
  const json = await responseJSON(fetcher, u.href, { credentials: 'omit' });
  const sales = parseSaleInfo(json);
  const offers = [];
  for (const item of json.response.store_items) {
    const appId = String(item?.appid);
    const s = sales.get(appId);
    // The discount may be that of another edition, not of the one the store sells first.
    if (!s || s.discount < min || typeof item.name !== 'string' || item.visible === false) continue;
    if ((item.content_descriptorids || []).some(x => ADULT.has(Number(x)))) continue;
    offers.push({
      provider: 'steam',
      appId,
      name: item.name.slice(0, 200),
      altName: item.name.slice(0, 200),
      bare: true, // no cover and no name in the user's language yet, see withDetails
      image: steamImage(appId),
      price: s.price,
      amount: s.amount,
      currency: detectedCurrency(s.price) || regionCurrency[country],
      discount: s.discount,
      originalPrice: s.originalPrice,
      ...(s.saleEnd ? { saleEnd: s.saleEnd } : {}),
      country,
      url: `https://store.steampowered.com/app/${appId}/`,
      priceStatus: 'ready',
    });
  }
  return { offers, total: Number(json.response.metadata?.total_matching_records) || 0 };
}
// Only the full title makes two offers one game: another edition has another price.
const saleTitle = o =>
  plainTitle(o.altName || o.name)
    .replace(/['’`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/ standard edition$/, '');
const unique = offers => [...new Map(offers.map(o => [o.appId, o])).values()];

// All Steam games with at least this discount.
async function steamFrom(fetcher, country, min) {
  const first = await steamPage(fetcher, country, min, 0);
  const rest = await inParallel(Math.max(0, Math.ceil(first.total / STEAM_COUNT) - 1), i =>
    steamPage(fetcher, country, min, STEAM_COUNT * (i + 1))
  );
  return unique([first, ...rest].flatMap(r => r.offers));
}
// All Epic games on sale.
async function epicAll(fetcher, country) {
  const first = await epicDeals(fetcher, country, 0, 'new');
  const rest = await inParallel(Math.max(0, Math.ceil(first.total / EPIC_PAGE) - 1), i =>
    epicDeals(fetcher, country, EPIC_PAGE * (i + 1), 'new')
  );
  return unique([first, ...rest].flatMap(r => r.offers));
}

class BiggestDeals {
  constructor(steamFetch, epicFetch) {
    this.steamFetch = steamFetch;
    this.epicFetch = epicFetch;
    this.lists = new Map();
  }
  // A list is kept for ten minutes; one that failed to load is asked for again.
  load(key, job) {
    const old = this.lists.get(key);
    if (old && Date.now() - old.at < FRESH_MS) return old.list;
    for (const [k, v] of this.lists) if (Date.now() - v.at >= FRESH_MS) this.lists.delete(k);
    const entry = { at: Date.now(), list: job() };
    this.lists.set(key, entry);
    entry.list.catch(() => this.lists.get(key) === entry && this.lists.delete(key));
    return entry.list;
  }
  steamLevel(country, min) {
    return this.load(`steam:${country}:${min}`, () => steamFrom(this.steamFetch, country, min));
  }
  epicSales(country) {
    return this.load(`epic:${country}`, () => epicAll(this.epicFetch, country));
  }
  // The thousand most popular Steam games on sale.
  steamTop(country) {
    return this.load(`top:${country}`, async () => (await steamPage(this.steamFetch, country, 1, 0)).offers);
  }
  // One card for a game on sale in both stores: offers → [[offer], [steamOffer, epicOffer], …],
  // in the order given. The offer of the other store is taken from the same list or from the
  // other store's sales; without an answer from that store the game keeps its one offer.
  async pair(offers, country) {
    const [top, epic] = await Promise.all([
      this.steamTop(country).catch(() => []),
      this.epicSales(country).catch(() => []),
    ]);
    const byTitle = { steam: new Map(), epic: new Map() };
    for (const o of [...offers, ...top, ...epic]) {
      const key = saleTitle(o);
      if (key && !byTitle[o.provider].has(key)) byTitle[o.provider].set(key, o);
    }
    const used = new Set();
    const id = o => o.provider + ':' + o.appId;
    const cards = [];
    for (const o of offers) {
      if (used.has(id(o))) continue;
      used.add(id(o));
      const other = byTitle[o.provider === 'steam' ? 'epic' : 'steam'].get(saleTitle(o));
      if (!other || used.has(id(other))) {
        cards.push([o]);
        continue;
      }
      used.add(id(other));
      cards.push(o.provider === 'steam' ? [o, other] : [other, o]);
    }
    return cards;
  }
  // `start` games are already shown. → { cards, next, errors: [[store, error]] }
  async page(provider, country, start = 0) {
    const errors = [];
    const ask = (name, wanted, job) =>
      wanted ? job().catch(e => (errors.push([name, e]), null)) : Promise.resolve(null);
    let level = 0;
    const steamLevel = () => ask('Steam', provider !== 'epic', () => this.steamLevel(country, LEVELS[level]));
    let [steam, epic] = await Promise.all([
      steamLevel(),
      ask('Epic Games', provider !== 'steam', () => this.epicSales(country)),
    ]);
    const biggest = c => c.reduce((x, o) => (o.discount > x.discount ? o : x));
    const merged = async () => {
      // Below this discount the Steam part is not read yet.
      const floor = steam && level < LEVELS.length - 1 ? LEVELS[level] : 1;
      const offers = [...(steam || []), ...(epic || [])];
      const cards = provider === 'all' ? await this.pair(offers, country) : offers.map(o => [o]);
      // Among equal discounts the stores take turns, each in its own order.
      const turns = {};
      return cards
        .map(c => ({ c, lead: biggest(c) }))
        .filter(x => x.lead.discount >= floor)
        .map(x => {
          const key = x.lead.provider + x.lead.discount;
          return { ...x, turn: (turns[key] = (turns[key] || 0) + 1) };
        })
        .sort((x, y) => y.lead.discount - x.lead.discount || x.turn - y.turn)
        .map(x => x.c);
    };
    let list = await merged();
    while (steam && list.length < start + PAGE && level < LEVELS.length - 1) {
      level++;
      steam = await steamLevel();
      if (steam) list = await merged();
    }
    const cards = await this.withDetails(list.slice(start, start + PAGE), country);
    const more = list.length > start + PAGE || (steam && level < LEVELS.length - 1);
    return { cards, next: more ? start + PAGE : null, errors };
  }
  // The lists hold English names (Epic's titles are matched with them) and no covers: both
  // are asked for the shown games only. Offers that are complete are left alone.
  async withDetails(cards, country) {
    const ids = cards
      .flat()
      .filter(o => o.bare)
      .map(o => o.appId);
    const info = ids.length
      ? await saleInfo(this.steamFetch, ids, country).catch(() => new Map())
      : new Map();
    return cards.map(c =>
      c.map(({ bare, ...o }) => {
        const s = bare && info.get(o.appId);
        return s ? { ...o, name: s.name || o.name, image: s.image || o.image } : o;
      })
    );
  }
}

module.exports = { BiggestDeals, PAGE };
