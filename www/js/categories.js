// Fixed categories and the keyword rules that guess one from the merchant name.

export const CATEGORIES = [
  ['groceries', 'Dagligvarer'],
  ['dining', 'Restaurant og café'],
  ['transport', 'Transport'],
  ['shopping', 'Shopping'],
  ['fun', 'Underholdning'],
  ['travel', 'Rejse og hotel'],
  ['subs', 'Abonnementer'],
  ['transfer', 'Overførsler'],
  ['other', 'Andet'],
];

export const categoryName = (id) => (CATEGORIES.find(([key]) => key === id) || CATEGORIES.at(-1))[1];

// Each entry is matched at the start of a word. Earlier categories win.
const RULES = {
  subs: ['netflix', 'spotify', 'disney\\+', 'disney plus', 'hbo', 'viaplay', 'youtube', 'apple\\.com', 'icloud', 'google one', 'audible', 'mofibo', 'yousee', 'telenor', 'telia', 'fitness world', 'puregym', 'abonnement'],
  dining: ['restaurant', 'café', 'cafe', 'caffe', 'kaffe', 'coffee', 'pizza', 'pizzeria', 'trattoria', 'sushi', 'burger', 'grill', 'bistro', 'bar\\b', 'bager', 'bakery', 'mcdonald', 'max\\b', 'kfc', 'subway', 'starbucks', 'espresso house', 'joe & the juice', 'lagkagehuset', 'sunset boulevard', 'wolt', 'just eat', 'just-eat', 'gelato', 'ramen', 'deli\\b', 'kebab'],
  groceries: ['netto', 'rema', 'føtex', 'fotex', 'bilka', 'lidl', 'aldi', 'meny', 'spar\\b', 'superbrugsen', 'brugsen', 'kvickly', 'dagli', 'irma', 'coop', '365discount', 'løvbjerg', 'min købmand', '7-eleven', '7 eleven', 'willys', 'hemköp', 'ica\\b', 'maxi ica', 'city gross', 'kiwi', 'edeka', 'rewe', 'tesco', 'carrefour', 'conad', 'mercadona', 'big c', 'tops\\b', 'købmand', 'slagter', 'supermarked', 'supermarket'],
  transport: ['dsb', 'rejsekort', 'movia', 'metro\\b', 'dot\\b', 'arriva', 'flixbus', 'circle k', 'q8', 'shell', 'ok benzin', 'uno-x', 'ingo\\b', 'benzin', 'tankstation', 'uber', 'taxa', 'taxi', 'bolt\\b', 'grab\\b', 'parkering', 'easypark', 'parkman', 'apcoa', 'brobizz', 'storebælt', 'øresundsbron', 'clever', 'spirii', 'ionity', 'supercharg', 'lime\\b', 'voi\\b', 'skånetrafiken'],
  travel: ['hotel', 'hostel', 'booking\\.com', 'airbnb', 'hotels\\.com', 'expedia', 'ryanair', 'norwegian', 'sas\\b', 'easyjet', 'airport', 'lufthavn', 'resort', 'camping', 'færge', 'scandlines', 'molslinjen', 'stena line', 'momondo'],
  fun: ['bio\\b', 'biograf', 'cinema', 'nordisk film', 'kinopolis', 'tivoli', 'liseberg', 'legoland', 'zoo', 'museum', 'teater', 'koncert', 'ticketmaster', 'billetlugen', 'steam', 'playstation', 'xbox', 'nintendo', 'bowling', 'festival'],
  shopping: ['h&m', 'zara', 'magasin', 'salling', 'ikea', 'jysk', 'bauhaus', 'silvan', 'harald nyborg', 'biltema', 'elgiganten', 'power\\b', 'proshop', 'komplett', 'amazon', 'zalando', 'temu', 'matas', 'normal\\b', 'søstrene grene', 'flying tiger', 'imerco', 'sport 24', 'sportmaster', 'intersport', 'xxl', 'bog & idé', 'apotek', 'clas ohlson'],
};

const PATTERNS = Object.entries(RULES).map(([id, words]) => [id, new RegExp(`(?<![\\p{L}\\d])(?:${words.join('|')})`, 'iu')]);

export const merchantKey = (merchant) => String(merchant || '').trim().toLowerCase();

/** The user's own choice for a merchant wins over the rules. */
export function categorize(merchant, source = null, remembered = {}) {
  const key = merchantKey(merchant);
  if (key && Object.hasOwn(remembered, key)) return remembered[key];
  const hit = PATTERNS.find(([, pattern]) => pattern.test(key));
  if (hit) return hit[0];
  return /mobilepay/i.test(`${source?.pkg || ''} ${source?.label || ''}`) ? 'transfer' : 'other';
}
