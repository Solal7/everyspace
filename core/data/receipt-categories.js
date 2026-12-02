// @ts-check
// Receipt categories and the plain keyword table used to pick one. Everything is visible here: no model, no hidden rules.
// A keyword matches whole words (or whole phrases), case-insensitively, in the vendor, the description and the line items.
// `mayQualify` is a reminder to ask an accountant, never a statement that something is deductible or qualifies.
// Order matters: when two categories match equally often, the earlier one wins.

/** @typedef {{kind: 'deduction'|'depreciation'|'energy_credit', why: string}} MayQualify */
/** @typedef {{key: string, label: string, keywords: string[], mayQualify: MayQualify[]}} ReceiptCategory */

const ASK = 'May qualify: ask your accountant.';
/** @param {'deduction'|'depreciation'|'energy_credit'} kind @param {string} why @returns {MayQualify} */
const q = (kind, why) => ({ kind, why: `${why} ${ASK}` });

/** @type {ReceiptCategory[]} */
export const RECEIPT_CATEGORIES = [
  { key: 'solar_energy', label: 'Solar and energy improvements',
    keywords: ['solar', 'photovoltaic', 'solar panel', 'battery storage', 'powerwall', 'heat pump', 'ev charger', 'insulation', 'energy star', 'tankless'],
    mayQualify: [q('energy_credit', 'Some energy improvements can come with a tax credit, and the rules and dates change.'), q('depreciation', 'The cost of an improvement is sometimes spread over several years.')] },
  { key: 'improvements', label: 'Improvements',
    keywords: ['remodel', 'renovation', 'addition', 'new roof', 'reroof', 'flooring', 'deck', 'fence', 'patio', 'pool installation', 'hot tub installation', 'install', 'installation', 'construction', 'contractor'],
    mayQualify: [q('depreciation', 'The cost of an improvement is sometimes spread over several years instead of counted at once.')] },
  { key: 'furnishings_equipment', label: 'Furnishings and equipment',
    keywords: ['furniture', 'mattress', 'sofa', 'couch', 'bed frame', 'appliance', 'refrigerator', 'fridge', 'washer', 'dryer', 'dishwasher', 'television', 'tv', 'lamp', 'rug', 'ikea', 'bedding', 'linens', 'hot tub'],
    mayQualify: [q('depreciation', 'Furnishings and equipment are sometimes written off over time.'), q('deduction', 'Smaller items are sometimes counted as an expense in the year you buy them.')] },
  { key: 'repairs_maintenance', label: 'Repairs and maintenance',
    keywords: ['repair', 'repairs', 'plumber', 'plumbing', 'handyman', 'hvac', 'maintenance', 'fix', 'electrician', 'locksmith', 'pest control', 'exterminator', 'paint', 'painting', 'lawn', 'landscaping', 'gardener', 'pool service', 'pool cleaning supplies'],
    mayQualify: [q('deduction', 'Repairs and upkeep of a rental are sometimes counted as an expense.')] },
  { key: 'cleaning', label: 'Cleaning',
    keywords: ['cleaning', 'cleaner', 'cleaners', 'maid', 'janitorial', 'housekeeping', 'laundry', 'laundromat', 'turnover'],
    mayQualify: [q('deduction', 'Cleaning for rental guests is sometimes counted as an expense.')] },
  { key: 'supplies', label: 'Supplies',
    keywords: ['supplies', 'soap', 'toilet paper', 'paper towels', 'paper towel', 'shampoo', 'trash bags', 'light bulbs', 'batteries', 'coffee', 'toiletries', 'detergent', 'sponges'],
    mayQualify: [q('deduction', 'Everyday supplies for a rental are sometimes counted as an expense.')] },
  { key: 'utilities', label: 'Utilities',
    keywords: ['electric', 'electricity', 'water', 'gas', 'internet', 'wifi', 'comcast', 'xfinity', 'utility', 'utilities', 'sewer', 'trash', 'waste', 'power', 'broadband'],
    mayQualify: [q('deduction', 'Utilities for a rental are sometimes counted as an expense, sometimes only in part.')] },
  { key: 'insurance', label: 'Insurance',
    keywords: ['insurance', 'premium', 'policy', 'liability'],
    mayQualify: [q('deduction', 'Insurance for a rental is sometimes counted as an expense.')] },
  { key: 'platform_fees', label: 'Platform fees',
    keywords: ['service fee', 'host fee', 'commission', 'channel fee', 'booking fee', 'airbnb', 'vrbo', 'booking.com', 'swimply', 'peerspace', 'spothero', 'neighbor.com'],
    mayQualify: [q('deduction', 'Fees paid to booking sites are sometimes counted as an expense.')] },
  { key: 'professional_services', label: 'Professional services',
    keywords: ['accountant', 'cpa', 'attorney', 'lawyer', 'legal', 'consultant', 'bookkeeping', 'bookkeeper', 'property manager', 'photographer', 'inspection', 'inspector', 'appraisal', 'tax preparation'],
    mayQualify: [q('deduction', 'Fees for professional help with a rental are sometimes counted as an expense.')] },
  { key: 'travel', label: 'Travel',
    keywords: ['mileage', 'flight', 'airline', 'airfare', 'hotel', 'uber', 'lyft', 'rental car', 'toll', 'tolls', 'train'],
    mayQualify: [q('deduction', 'Travel for a rental is sometimes counted as an expense, with rules about what counts.')] },
  { key: 'other', label: 'Other', keywords: [], mayQualify: [] },
];

export const CATEGORY_KEYS = Object.freeze(RECEIPT_CATEGORIES.map((c) => c.key));
