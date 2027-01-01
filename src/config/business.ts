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
    role: 'Veterinary Practitioner (designation subject to credential confirmation)',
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
 * Root-relative URLs to bundled photography stored in `src/assets/images/`.
 * Vite's `copy-unbundled-src-assets` plugin in `vite.config.ts` copies this directory
 * into `dist/src/assets/` during production builds so these paths keep working.
 */
export const PHOTO_ASSETS = {
  heroClinic: '/src/assets/images/hero_vet_clinic_1798574454151.jpg',
  cattle: '/src/assets/images/cattle_livestock_uganda_1798574454775.jpg',
  poultry: '/src/assets/images/poultry_farm_care_1798574455410.jpg',
  goatsSheep: '/src/assets/images/goats_sheep_herd_1798574454639.jpg',
  companionPets: '/src/assets/images/companion_cat_dog_1798574456032.jpg',
  pharmacy: '/src/assets/images/vet_pharmacy_shelves_1798574456720.jpg',
  pigs: '/src/assets/images/swine_pig_farm_uganda_1798574750480.jpg',
  horse: '/src/assets/images/horse_care_paddock_1798574750464.jpg',
  farmVisit: '/src/assets/images/vet_farm_visit_cattle_1798574751071.jpg',
  vaccination: '/src/assets/images/vet_vaccination_care_1798574751324.jpg',
} as const;

/** Summary cards for the core veterinary services displayed on the home/services pages. */
export const DETAILED_SERVICES = [
  {
    index: '01',
    slug: 'pet-healthcare',
    title: 'Pet Healthcare',
    category: 'Companion Animals',
    image: PHOTO_ASSETS.companionPets,
    alt: 'Healthy dog and cat seated calmly in a veterinary clinic waiting room',
    summary:
      'Routine check-ups, illness diagnosis, treatment, vaccination, and parasite prevention for dogs and cats.',
  },
  {
    index: '02',
    slug: 'livestock-healthcare',
    title: 'Livestock Healthcare',
    category: 'Farm Animals',
    image: PHOTO_ASSETS.cattle,
    alt: 'Healthy dairy and East African cattle grazing on green pasture in Uganda',
    summary:
      'Clinical care, herd health planning, and field treatment for cattle, goats, sheep, pigs, and equines.',
  },
  {
    index: '03',
    slug: 'poultry-healthcare',
    title: 'Poultry Healthcare',
    category: 'Flock Health',
    image: PHOTO_ASSETS.poultry,
    alt: 'Healthy brown layer chickens inside a clean modern poultry house',
    summary:
      'Flock examinations, vaccination schedules, disease prevention, and practical biosecurity advice for poultry farmers.',
  },
  {
    index: '04',
    slug: 'animal-consultations',
    title: 'Animal Consultations',
    category: 'Clinical Care',
    image: PHOTO_ASSETS.heroClinic,
    alt: 'Veterinary doctor examining a dog with a stethoscope in a clinic',
    summary:
      'Structured consultations covering symptoms, nutrition, preventive care, and appropriate treatment options.',
  },
  {
    index: '05',
    slug: 'vaccination',
    title: 'Vaccination',
    category: 'Prevention',
    image: PHOTO_ASSETS.vaccination,
    alt: 'Veterinarian gently examining a young dog during a routine vaccination checkup',
    summary:
      'Scheduled immunisation programs for pets, livestock, and poultry flocks using properly stored vaccines.',
  },
  {
    index: '06',
    slug: 'deworming',
    title: 'Deworming',
    category: 'Parasite Control',
    image: PHOTO_ASSETS.goatsSheep,
    alt: 'East African goats and sheep grazing in a sunlit green paddock',
    summary:
      'Targeted internal and external parasite control schedules for dogs, cats, cattle, goats, sheep, and pigs.',
  },
  {
    index: '07',
    slug: 'disease-diagnosis-management',
    title: 'Disease Diagnosis & Management',
    category: 'Clinical Care',
    image: PHOTO_ASSETS.pigs,
    alt: 'Healthy pigs in a clean bright modern piggery in Uganda',
    summary:
      'Prompt assessment, differential diagnosis, containment guidance, and ongoing monitoring for animal illnesses.',
  },
  {
    index: '08',
    slug: 'animal-treatment',
    title: 'Animal Treatment',
    category: 'Clinical Care',
    image: PHOTO_ASSETS.horse,
    alt: 'Healthy glossy bay horse standing calmly in a sunlit green paddock',
    summary:
      'Responsible medication administration, wound care, supportive therapy, and recovery follow-up.',
  },
  {
    index: '09',
    slug: 'farm-visits',
    title: 'Farm Visits',
    category: 'Mobile Veterinary Care',
    image: PHOTO_ASSETS.farmVisit,
    alt: 'Veterinary doctor performing a field health check on a dairy cow in Uganda',
    summary:
      'On-site herd and flock evaluations, treatment, and management recommendations across Entebbe and nearby areas.',
  },
  {
    index: '10',
    slug: 'on-call-veterinary-services',
    title: 'On-Call Veterinary Services',
    category: 'Urgent Response',
    image: PHOTO_ASSETS.pharmacy,
    alt: 'Well-organized veterinary pharmacy shelving with medicines and animal supplies',
    summary:
      'Direct phone dispatch for urgent animal health cases, emergencies, and timely field consultations.',
  },
] as const;

/** High-level shop category filters used on summary sections of the public website. */
export const SHOP_CATEGORIES = [
  { key: 'all', label: 'All Supplies' },
  { key: 'medicine', label: 'Medicines' },
  { key: 'vaccine', label: 'Vaccines' },
  { key: 'dewormer', label: 'Dewormers' },
  { key: 'feed', label: 'Animal Feeds' },
  { key: 'supplement', label: 'Supplements' },
  { key: 'poultry_supply', label: 'Poultry Supplies' },
  { key: 'pet_supply', label: 'Pet Supplies' },
  { key: 'equipment', label: 'Livestock Equipment' },
] as const;

/** Clinic differentiators displayed in the "Why Choose Us" section of the website. */
export const WHY_CHOOSE_US = [
  {
    title: 'Five Years of Field Experience',
    description:
      'Practical hands-on experience caring for companion pets, poultry flocks, and livestock across varied clinical and farm settings.',
  },
  {
    title: 'On-Call Veterinary Support',
    description:
      'Reach the veterinary team directly by phone or WhatsApp for urgent animal health concerns and scheduled farm visits.',
  },
  {
    title: 'Comprehensive Animal Healthcare',
    description:
      'Support for dogs, cats, cattle, goats, sheep, pigs, poultry, and horses under one integrated veterinary practice.',
  },
  {
    title: 'Integrated Veterinary Shop',
    description:
      'Access medicines, vaccines, dewormers, feeds, supplements, and livestock supplies alongside professional dosing guidance.',
  },
  {
    title: 'Customer-Focused Care',
    description:
      'Clear communication, honest advice, and practical follow-up aimed at supporting animal welfare and farm productivity.',
  },
  {
    title: 'Convenient Entebbe Road Location',
    description:
      'Located at Abaita Ababiri along Entebbe Road for convenient walk-in visits, supply pickup, and rapid dispatch nearby.',
  },
] as const;

/** Logical workspaces rendered by the application shell. */
export type AppEnvironment =
  | 'public'
  | 'clinic'
  | 'pharmacy'
  | 'staff'
  | 'customer';
