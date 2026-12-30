// Fixed categories and the keyword rules that guess one from the merchant name.

import { t } from './i18n/index.js';

export const CATEGORIES = ['groceries', 'dining', 'transport', 'shopping', 'fun', 'travel', 'subs', 'transfer', 'fees', 'other'];

export const categoryName = (id) => t(`category.${CATEGORIES.includes(id) ? id : 'other'}`);

/** [value, label] pairs for a select. */
export const categoryOptions = () => CATEGORIES.map((id) => [id, categoryName(id)]);

// Each entry is matched at the start of a word. Earlier categories win.
const RULES = {
  fees: ['atm[- ]?(?:fee|gebyr|avgift)', 'cash withdrawal fee', 'withdrawal fee', 'cash advance fee', 'hævegebyr', 'uttagsavgift', 'uttaksgebyr', 'geldautomatengebühr', 'frais de retrait', 'comisión (?:de |por )?cajero'],
  subs: ['netflix', 'spotify', 'disney\\+', 'disney plus', 'hbo', 'viaplay', 'youtube', 'apple\\.com', 'icloud', 'google one', 'audible',
    'mofibo', 'yousee', 'telenor', 'telia', 'fitness world', 'puregym', 'prime video', 'amazon prime', 'deezer', 'tidal', 'dazn',
    'abonnement', 'abonnemang', 'prenumeration', 'subscription', 'suscripci[oó]n'],
  dining: ['restaura', 'ristorante', 'café', 'cafe', 'caffe', 'kaffe', 'kafé', 'coffee', 'pizza', 'pizzeria', 'trattoria', 'sushi',
    'burger', 'grill', 'bistro', 'brasserie', 'bar\\b', 'pub\\b', 'bager', 'bakeri', 'bakery', 'bäckerei', 'konditor', 'boulangerie',
    'p[aâ]tisserie', 'panader[ií]a', 'cafeter[ií]a', 'gasthaus', 'gaststätte', 'imbiss', 'eiscafe', 'mcdonald', 'max\\b', 'kfc',
    'subway', 'starbucks', 'espresso house', 'joe & the juice', 'lagkagehuset', 'sunset boulevard', 'wolt', 'just eat', 'just-eat',
    'uber ?eats', 'deliveroo', 'lieferando', 'glovo', 'foodora', 'doordash', 'gelato', 'ramen', 'deli\\b', 'diner\\b', 'kebab'],
  groceries: ['netto', 'rema', 'føtex', 'fotex', 'bilka', 'lidl', 'aldi', 'meny', 'spar\\b', 'superbrugsen', 'brugsen', 'kvickly', 'dagli',
    'irma', 'coop', '365discount', 'løvbjerg', 'min købmand', '7-eleven', '7 eleven', 'willys', 'hemköp', 'ica\\b', 'maxi ica',
    'city gross', 'kiwi', 'bunnpris', 'edeka', 'rewe', 'kaufland', 'penny\\b', 'bio company', 'tesco', 'sainsbury', 'asda', 'morrisons',
    'waitrose', 'walmart', 'kroger', 'costco', 'safeway', 'whole foods', 'trader joe', 'woolworths', 'coles\\b', 'carrefour', 'auchan',
    'leclerc', 'intermarch[eé]', 'monoprix', 'conad', 'mercadona', 'migros', 'denner', 'biedronka', 'big c', 'tops\\b',
    'købmand', 'slagter', 'supermarked', 'supermarket', 'supermarch[eé]', 'supermercado', 'supermarkt', 'grocer', 'épicerie',
    'lebensmittel', 'mataffär', 'matbutik', 'livsmedel', 'dagligvare'],
  transport: ['dsb', 'rejsekort', 'movia', 'metro\\b', 'dot\\b', 'arriva', 'flixbus', 'flixtrain', 'circle k', 'q8', 'shell',
    'ok benzin', 'uno-x', 'ingo\\b', 'esso', 'bp\\b', 'aral', 'repsol', 'benzin', 'bensin', 'petrol', 'fuel', 'gas station',
    'tankstation', 'tankstelle', 'gasolinera', 'station-service', 'uber', 'lyft', 'free ?now', 'cabify', 'didi', 'taxa', 'taxi',
    'bolt\\b', 'grab\\b', 'parkering', 'parking', 'parkhaus', 'aparcamiento', 'stationnement', 'easypark', 'parkman', 'apcoa',
    'brobizz', 'storebælt', 'øresundsbron', 'clever', 'spirii', 'ionity', 'supercharg', 'lime\\b', 'voi\\b', 'skånetrafiken',
    'deutsche bahn', 'db vertrieb', 'sncf', 'renfe', 'sj\\b', 'vy\\b', 'ruter', 'tfl\\b', 'trainline', 'train\\b', 'bus\\b'],
  travel: ['hotel', 'hôtel', 'hostel', 'herberge', 'jugendherberge', 'auberge', 'booking\\.com', 'airbnb', 'hotels\\.com', 'expedia',
    'agoda', 'trip\\.com', 'marriott', 'hilton', 'scandic', 'ryanair', 'norwegian', 'sas\\b', 'easyjet', 'lufthansa', 'airlines?\\b',
    'airways', 'airport', 'lufthavn', 'flughafen', 'flygplats', 'flyplass', 'a[eé]roport', 'aeropuerto', 'resort', 'camping', 'færge',
    'scandlines', 'molslinjen', 'stena line', 'momondo'],
  fun: ['bio\\b', 'biograf', 'kino', 'cine\\b', 'cin[eé]ma', 'nordisk film', 'kinopolis', 'tivoli', 'liseberg', 'legoland', 'zoo',
    'museum', 'mus[eé]e', 'museo', 'teater', 'theater', 'theatre', 'teatro', 'théâtre', 'koncert', 'konsert', 'konzert', 'concert',
    'ticketmaster', 'billetlugen', 'eventim', 'steam', 'playstation', 'xbox', 'nintendo', 'bowling', 'festival'],
  shopping: ['h&m', 'zara', 'magasin', 'salling', 'ikea', 'jysk', 'bauhaus', 'silvan', 'harald nyborg', 'biltema', 'elgiganten',
    'elkjøp', 'mediamarkt', 'media markt', 'fnac', 'best buy', 'power\\b', 'proshop', 'komplett', 'amazon', 'zalando', 'temu',
    'shein', 'matas', 'normal\\b', 'søstrene grene', 'flying tiger', 'imerco', 'sport 24', 'sportmaster', 'intersport', 'decathlon',
    'xxl', 'uniqlo', 'primark', 'el corte ingl[eé]s', 'target\\b', 'boots\\b', 'rossmann', 'dm-drogerie', 'drogerie', 'bog & idé',
    'apotek', 'apotheke', 'farmacia', 'pharmacie', 'pharmacy', 'clas ohlson'],
};

// Chinese is written without spaces, so these are matched anywhere in the name.
const CHINESE = {
  fees: ['取款手续费', '取现手续费'],
  subs: ['订阅', '会员'],
  dining: ['餐厅', '餐馆', '饭店', '咖啡', '奶茶', '火锅', '面包', '美团', '饿了么', '星巴克', '麦当劳', '肯德基'],
  groceries: ['超市', '便利店', '盒马', '沃尔玛', '家乐福'],
  transport: ['滴滴', '地铁', '出租车', '高铁', '铁路', '加油', '停车', '公交'],
  travel: ['酒店', '宾馆', '民宿', '机票', '航空', '携程', '机场'],
  fun: ['电影', '影院', '影城', '博物馆', '游乐'],
  shopping: ['淘宝', '天猫', '京东', '拼多多', '药房', '药店', '商场', '百货'],
};

const PATTERNS = Object.entries(RULES).map(([id, words]) => [id,
  new RegExp(`(?<![\\p{L}\\d])(?:${words.join('|')})${CHINESE[id] ? `|${CHINESE[id].join('|')}` : ''}`, 'iu')]);

export const merchantKey = (merchant) => String(merchant || '').trim().toLowerCase();

// Which rule a name matches depends on the name alone, and the same names come back again and again.
const matched = new Map();

function byRule(key) {
  let id = matched.get(key);
  if (id === undefined) {
    id = PATTERNS.find(([, pattern]) => pattern.test(key))?.[0] ?? null;
    if (matched.size >= 20_000) matched.clear();
    matched.set(key, id);
  }
  return id;
}

/** The user's own choice for a merchant wins over the rules. */
export function categorize(merchant, source = null, remembered = {}) {
  const key = merchantKey(merchant);
  if (key && Object.hasOwn(remembered, key)) return remembered[key];
  const hit = byRule(key);
  if (hit) return hit;
  return /mobilepay|swish|vipps|venmo|bizum/i.test(`${source?.pkg || ''} ${source?.label || ''}`) ? 'transfer' : 'other';
}
