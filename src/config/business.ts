/**
 * @fileoverview Single source of truth for static business identity, contact numbers,
 * veterinarian profile defaults, local photo assets, and homepage highlights.
 *
 * Customisation tip: Updating phone numbers, WhatsApp links, location, or doctor bio
 * here updates the public website header, footer, on-call pages, and fallback displays.
 * Some fields (opening hours, social URLs, doctor portrait, bio/designation override)
 * can also be overridden dynamically via the Portal CMS (`site_settings` table).
 */
export const BUSINESS = {
  name: 'Hope Veterinary Services',
  shortName: 'Hope Vet',
  location: 'Abaita Ababiri, along Entebbe Road, Entebbe, Uganda',
  streetAddress: 'Abaita Ababiri, Entebbe Road',
  city: 'Entebbe',
  country: 'Uganda',
  cityRegion: 'Entebbe, Uganda',
  phones: [
    {
      display: '+256 766 781 392',
      href: 'tel:+256766781392',
      whatsappHref: 'https://wa.me/256766781392',
      raw: '+256766781392',
    },
    {
      display: '+256 746 523 215',
      href: 'tel:+256746523215',
      whatsappHref: 'https://wa.me/256746523215',
      raw: '+256746523215',
    },
  ],
  doctor: {
    name: 'Mukisa Isa',
    role: 'Veterinary practitioner',
    experience: 'Five years in the veterinary field',
    education: 'Bukalasa Agricultural College',
    shortIntro:
      'Veterinary practitioner serving Abaita Ababiri and Entebbe with five years of field experience in animal healthcare, farm visits, and veterinary supply guidance.',
    bio: 'Mukisa Isa is a veterinary practitioner affiliated with Hope Veterinary Services in Abaita Ababiri along Entebbe Road, Uganda. Educated at Bukalasa Agricultural College and bringing five years of practical experience in the veterinary field, he focuses on attentive animal examination, responsible treatment, preventive livestock and poultry health, and clear guidance for animal owners and farmers.',
    areasOfPractice: [
      'Pet healthcare',
      'Livestock healthcare',
      'Poultry healthcare',
      'Animal examination',
      'Disease management',
      'Vaccination',
      'Deworming',
      'Farm veterinary services',
      'On-call veterinary services',
    ],
  },
} as const;

/**
 * Website photographs, stored in `public/images` at two widths (`-640` and `-1200`).
 * `SafeImage` picks the smaller one on phones. These are illustrations, not pictures of the
 * clinic or its staff, so captions and alternative text must not present them as such.
 */
export const PHOTO_ASSETS = {
  heroClinic: '/images/clinic-consultation-1200.webp',
  cattle: '/images/cattle-1200.webp',
  poultry: '/images/poultry-1200.webp',
  goatsSheep: '/images/goats-sheep-1200.webp',
  companionPets: '/images/pets-1200.webp',
  pharmacy: '/images/pharmacy-shelves-1200.webp',
  pigs: '/images/pigs-1200.webp',
  horse: '/images/horse-1200.webp',
  farmVisit: '/images/farm-visit-1200.webp',
  vaccination: '/images/vaccination-1200.webp',
} as const;

/** Maps photo addresses saved by earlier versions of the website editor to the current files. */
const LEGACY_PHOTOS: Array<[prefix: string, photo: string]> = [
  ['hero_vet_clinic', PHOTO_ASSETS.heroClinic],
  ['cattle_livestock', PHOTO_ASSETS.cattle],
  ['poultry_farm', PHOTO_ASSETS.poultry],
  ['goats_sheep', PHOTO_ASSETS.goatsSheep],
  ['companion_cat_dog', PHOTO_ASSETS.companionPets],
  ['vet_pharmacy', PHOTO_ASSETS.pharmacy],
  ['swine_pig', PHOTO_ASSETS.pigs],
  ['horse_care', PHOTO_ASSETS.horse],
  ['vet_farm_visit', PHOTO_ASSETS.farmVisit],
  ['vet_vaccination', PHOTO_ASSETS.vaccination],
];

export function resolvePhotoUrl(url: string): string {
  if (!url.startsWith('/src/assets/images/')) return url;
  const file = url.slice('/src/assets/images/'.length);
  return LEGACY_PHOTOS.find(([prefix]) => file.startsWith(prefix))?.[1] ?? url;
}

/** What clients can expect, shown on the About page. */
export const WHY_CHOOSE_US = [
  {
    title: 'The animal is examined first',
    description: 'We ask what you have seen, examine the animal, then explain what we think is wrong and the options.',
  },
  {
    title: 'You can reach us by phone or WhatsApp',
    description: 'Call when something is urgent, or send a photo and a short description if you are not sure.',
  },
  {
    title: 'We come to the farm',
    description: 'Herds and flocks are best seen where they live. Visits can be booked around Entebbe and nearby areas.',
  },
  {
    title: 'Medicines are explained',
    description: 'You are told the dose, how long to give it, and how long to wait before using milk, meat or eggs.',
  },
  {
    title: 'Records are kept',
    description: 'Treatments and vaccination dates are written down, so the next visit starts from what is already known.',
  },
  {
    title: 'Supplies in the same place',
    description: 'The shop stocks medicines, dewormers, feeds and equipment, and you can ask the vet before you buy.',
  },
] as const;
