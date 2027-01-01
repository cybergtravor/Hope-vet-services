/**
 * @fileoverview Default catalog definitions for the public website:
 * shop filter categories, blog article categories, urgent on-call scenarios, and the
 * 12 veterinary service detail pages used as offline/initial fallbacks when the
 * `services_content` CMS table has not overridden them.
 */
import { PHOTO_ASSETS } from './business.ts';
import type { ServicePageContent } from '@/src/types/domain.ts';

/** Category filters displayed on the public `/shop` catalogue page. */
export const FULL_SHOP_CATEGORIES = [
  { key: 'all', label: 'All Products' },
  { key: 'veterinary_medicines', label: 'Veterinary medicines' },
  { key: 'vaccines', label: 'Vaccines' },
  { key: 'dewormers', label: 'Dewormers' },
  { key: 'animal_feeds', label: 'Animal feeds' },
  { key: 'poultry_feeds', label: 'Poultry feeds' },
  { key: 'livestock_supplements', label: 'Livestock supplements' },
  { key: 'vitamins_minerals', label: 'Vitamins and minerals' },
  { key: 'pet_care_products', label: 'Pet-care products' },
  { key: 'poultry_equipment', label: 'Poultry equipment' },
  { key: 'livestock_equipment', label: 'Livestock equipment' },
  { key: 'animal_hygiene_products', label: 'Animal hygiene products' },
] as const;

/** Supported topic categories for the CMS-managed Animal Health Blog. */
export const BLOG_CATEGORIES = [
  'Pet care',
  'Poultry management',
  'Livestock health',
  'Animal nutrition',
  'Vaccination',
  'Disease prevention',
  'Farm hygiene',
  'Responsible animal healthcare',
] as const;

/** Urgent situations listed on the `/on-call` emergency triage page. */
export const ON_CALL_SCENARIOS = [
  'Sick animals',
  'Livestock emergencies',
  'Poultry health concerns',
  'Animal injuries',
  'Difficult animal births',
  'Sudden changes in animal health',
  'Farm veterinary assistance',
] as const;

/**
 * Built-in content for all 12 public veterinary service detail pages (`/services/:slug`).
 * Also used by `/sitemap.xml` in `server.ts` so every service route is indexed.
 */
export const DEFAULT_SERVICE_PAGES: ServicePageContent[] = [
  {
    slug: 'general-veterinary-consultations',
    title: 'General Veterinary Consultations',
    category: 'Clinical Care',
    summary:
      'Thorough history-taking, physical assessment, and clear care planning for companion animals, poultry, and farm livestock.',
    description:
      'A general veterinary consultation provides a structured clinical review of your animal’s health, nutrition, housing, and preventive care history. Every visit prioritises responsible assessment before recommending any treatment or medication.',
    animalsCovered: 'Dogs, cats, cattle, goats, sheep, pigs, poultry, and horses',
    whatToExpect: [
      'Review of symptoms, duration, feeding habits, and previous treatments.',
      'Gentle physical examination appropriate to the animal species.',
      'Plain-language explanation of findings and recommended next steps.',
      'Guidance on whether medication, monitoring, or follow-up visits are needed.',
    ],
    whenToSeekHelp: [
      'Noticeable drop in appetite, water intake, or normal activity.',
      'Persistent coughing, sneezing, nasal discharge, or laboured breathing.',
      'Changes in stool consistency, urination, or body condition.',
      'Routine wellness checks before breeding, transport, or adding new stock.',
    ],
    imageUrl: PHOTO_ASSETS.heroClinic,
    relatedSlugs: ['disease-examination-management', 'animal-treatment', 'farm-visits'],
    isPublished: true,
    sortOrder: 1,
  },
  {
    slug: 'dog-cat-healthcare',
    title: 'Dog and Cat Healthcare',
    category: 'Companion Animals',
    summary:
      'Compassionate check-ups, illness care, vaccination planning, and parasite prevention for household dogs and cats.',
    description:
      'Dogs and cats benefit from regular veterinary attention at every stage of life. Hope Veterinary Services offers calm clinical examinations, preventive scheduling, nutritional advice, and prompt care when your pet appears unwell.',
    animalsCovered: 'Dogs, puppies, cats, and kittens',
    whatToExpect: [
      'Stress-minimising handling during clinic or scheduled visits.',
      'Weight, coat, eye, ear, oral, and general wellness evaluation.',
      'Tailored guidance on vaccination and deworming schedules.',
      'Safe veterinary guidance without unsupervised self-medication.',
    ],
    whenToSeekHelp: [
      'Vomiting, diarrhoea, lethargy, or refusal to eat for more than a day.',
      'Limping, visible wounds, swelling, or signs of discomfort.',
      'Scratching, hair loss, fleas, ticks, or ear irritation.',
      'Annual health checks and puppy or kitten preventive visits.',
    ],
    imageUrl: PHOTO_ASSETS.companionPets,
    relatedSlugs: ['animal-vaccinations', 'deworming', 'general-veterinary-consultations'],
    isPublished: true,
    sortOrder: 2,
  },
  {
    slug: 'cattle-healthcare',
    title: 'Cattle Healthcare',
    category: 'Livestock Healthcare',
    summary:
      'Preventive and curative herd care for dairy and beef cattle, both on-farm and through consultation.',
    description:
      'Healthy cattle are essential for milk yield, growth, and farm resilience. We support Entebbe-area dairy and beef farmers with clinical examination, herd disease control, parasite management, and responsible treatment plans.',
    animalsCovered: 'Dairy cows, bulls, heifers, beef cattle, and calves',
    whatToExpect: [
      'Assessment of individual sick animals or wider herd concerns.',
      'Review of grazing, zero-grazing hygiene, water supply, and mineral support.',
      'Responsible medication plans noting withdrawal considerations where applicable.',
      'Clear recordable guidance for ongoing herd monitoring.',
    ],
    whenToSeekHelp: [
      'Sudden fall in milk production, swelling of the udder, or abnormal milk.',
      'Fever, dullness, separation from the herd, or rapid weight loss.',
      'Difficult calving, retained placenta, or weak newborn calves.',
      'Suspected tick-borne illness, lameness, or repeated parasite problems.',
    ],
    imageUrl: PHOTO_ASSETS.cattle,
    relatedSlugs: ['farm-visits', 'on-call-veterinary-services', 'deworming'],
    isPublished: true,
    sortOrder: 3,
  },
  {
    slug: 'goat-sheep-healthcare',
    title: 'Goat and Sheep Healthcare',
    category: 'Small Ruminants',
    summary:
      'Practical herd health, parasite control, nutritional advice, and prompt illness treatment for small ruminants.',
    description:
      'Goats and sheep are vulnerable to internal parasites, respiratory infections, and nutritional deficiencies. Our veterinary support helps farmers detect concerns early and maintain productive, resilient flocks.',
    animalsCovered: 'Local and improved goats, kids, sheep, and lambs',
    whatToExpect: [
      'Individual or group health inspection for flock-level patterns.',
      'Appropriate deworming and tick-control program guidance.',
      'Practical housing ventilation, bedding, and feeding advice.',
      'Support with breeding soundness and newborn kid or lamb care.',
    ],
    whenToSeekHelp: [
      'Pale membranes, bottle-jaw swelling, rough coat, or diarrhoea.',
      'Coughing, nasal discharge, or sudden deaths in the flock.',
      'Lameness, hoof overgrowth, or udder swelling.',
      'Difficult birthing or refusal to nurse.',
    ],
    imageUrl: PHOTO_ASSETS.goatsSheep,
    relatedSlugs: ['deworming', 'cattle-healthcare', 'farm-visits'],
    isPublished: true,
    sortOrder: 4,
  },
  {
    slug: 'poultry-healthcare',
    title: 'Poultry Healthcare',
    category: 'Flock Health',
    summary:
      'Flock examinations, vaccination schedules, biosecurity guidance, and rapid response for poultry diseases.',
    description:
      'Whether managing backyard birds or commercial layers and broilers, early veterinary intervention protects flock survival and egg or meat production. We advise on prevention, hygiene, nutrition, and responsible veterinary care.',
    animalsCovered: 'Layers, broilers, local chickens, turkeys, and ducks',
    whatToExpect: [
      'Evaluation of flock behaviour, droppings, litter moisture, and ventilation.',
      'Review of vaccination records, feeding program, and water quality.',
      'Isolation and biosecurity recommendations to limit disease spread.',
      'Veterinary-guided treatment plans avoiding improper drug misuse.',
    ],
    whenToSeekHelp: [
      'Sudden rise in mortality or multiple birds appearing huddled and quiet.',
      'Respiratory sounds, swollen eyes, twisted necks, or wing droop.',
      'Marked drop in egg production or weak-shelled eggs.',
      'Watery or bloody droppings across the poultry house.',
    ],
    imageUrl: PHOTO_ASSETS.poultry,
    relatedSlugs: ['animal-vaccinations', 'disease-examination-management', 'farm-visits'],
    isPublished: true,
    sortOrder: 5,
  },
  {
    slug: 'pig-healthcare',
    title: 'Pig Healthcare',
    category: 'Swine Healthcare',
    summary:
      'Routine swine herd checks, parasite management, farrowing support, and biosecurity advice for piggeries.',
    description:
      'Effective pig farming relies on strict hygiene, balanced nutrition, timely deworming, and fast veterinary response to illness. Hope Veterinary Services supports pig farmers across Entebbe and neighbouring areas.',
    animalsCovered: 'Sows, boars, growers, finishers, and piglets',
    whatToExpect: [
      'Clinical assessment of affected pigs alongside pen hygiene evaluation.',
      'Guidance on biosecurity measures to protect against contagious disease.',
      'Advice on sow care, piglet vitality, and routine preventive schedules.',
      'Responsible veterinary-prescribed care rather than unguided dosing.',
    ],
    whenToSeekHelp: [
      'Sudden high fever, skin discoloration, or refusal to feed.',
      'Coughing, laboured breathing, or scouring in piglets.',
      'Difficult farrowing or weak, unthrifty litters.',
      'Skin irritation, mange signs, or poor weight gain.',
    ],
    imageUrl: PHOTO_ASSETS.pigs,
    relatedSlugs: ['farm-visits', 'deworming', 'disease-examination-management'],
    isPublished: true,
    sortOrder: 6,
  },
  {
    slug: 'animal-vaccinations',
    title: 'Animal Vaccinations',
    category: 'Preventive Care',
    summary:
      'Properly guided immunisation programs for pets, livestock, and poultry flocks.',
    description:
      'Vaccination helps prevent serious, costly, and sometimes fatal animal diseases. Vaccines require appropriate cold-chain handling, correct timing, and healthy animal assessment before administration.',
    animalsCovered: 'Dogs, cats, cattle, goats, sheep, pigs, and poultry flocks',
    whatToExpect: [
      'Pre-vaccination health check to confirm the animal is fit for immunisation.',
      'Schedule planning tailored to animal age, species, and farm risk.',
      'Documentation of vaccination date and next booster reminder.',
      'Post-vaccination monitoring advice for owners and farmers.',
    ],
    whenToSeekHelp: [
      'Puppies, kittens, calves, or chicks entering routine vaccination age.',
      'Preparing poultry flocks prior to stocking or seasonal risks.',
      'When booster dates are due or vaccination history is uncertain.',
      'Before introducing newly acquired animals into an existing herd or flock.',
    ],
    imageUrl: PHOTO_ASSETS.vaccination,
    relatedSlugs: ['dog-cat-healthcare', 'poultry-healthcare', 'cattle-healthcare'],
    isPublished: true,
    sortOrder: 7,
  },
  {
    slug: 'deworming',
    title: 'Deworming',
    category: 'Parasite Control',
    summary:
      'Targeted internal and external parasite control schedules guided by veterinary assessment.',
    description:
      'Internal worms and external parasites reduce growth, immunity, milk yield, and pet comfort. Responsible deworming avoids unnecessary resistance by using suitable products and correct timing determined with veterinary advice.',
    animalsCovered: 'Dogs, cats, cattle, goats, sheep, pigs, and horses',
    whatToExpect: [
      'Assessment of species, weight estimate, and grazing or housing conditions.',
      'Selection of appropriate parasite control approach under veterinary guidance.',
      'Recommendations on pasture rotation, hygiene, and tick control.',
      'Clear calendar planning for follow-up deworming.',
    ],
    whenToSeekHelp: [
      'Unexplained weight loss, pot-bellied young animals, or dull coat.',
      'Persistent diarrhoea or pale gums and eyelids.',
      'Routine seasonal deworming for pets and grazing livestock.',
      'Heavy tick, flea, or lice burden requiring safe management.',
    ],
    imageUrl: PHOTO_ASSETS.goatsSheep,
    relatedSlugs: ['goat-sheep-healthcare', 'dog-cat-healthcare', 'cattle-healthcare'],
    isPublished: true,
    sortOrder: 8,
  },
  {
    slug: 'disease-examination-management',
    title: 'Disease Examination and Management',
    category: 'Diagnostics & Care',
    summary:
      'Systematic clinical evaluation, isolation planning, and ongoing disease management.',
    description:
      'Correctly identifying the likely cause of illness is the safest foundation for animal recovery and protecting healthy herds or pets. We avoid guesswork and explain practical biosecurity and management steps clearly.',
    animalsCovered: 'Dogs, cats, cattle, goats, sheep, pigs, poultry, and horses',
    whatToExpect: [
      'Structured clinical examination of individual animals or affected groups.',
      'Discussion of possible causes and isolation measures to prevent spread.',
      'Targeted management and treatment strategy with realistic expectations.',
      'Scheduled monitoring to track recovery or adjust care.',
    ],
    whenToSeekHelp: [
      'Multiple animals showing similar signs within a short period.',
      'Conditions that fail to improve or worsen after initial care.',
      'Suspected contagious infections affecting household pets or farms.',
      'Unexplained sudden illness or loss of stock.',
    ],
    imageUrl: PHOTO_ASSETS.horse,
    relatedSlugs: ['general-veterinary-consultations', 'animal-treatment', 'farm-visits'],
    isPublished: true,
    sortOrder: 9,
  },
  {
    slug: 'animal-treatment',
    title: 'Animal Treatment',
    category: 'Clinical Care',
    summary:
      'Responsible veterinary-directed treatment, supportive care, and recovery follow-up.',
    description:
      'Treatment decisions must always be guided by veterinary examination to protect animal safety, prevent drug resistance, and respect withdrawal periods in food-producing animals. Never administer prescription medicines without appropriate veterinary direction.',
    animalsCovered: 'Dogs, cats, cattle, goats, sheep, pigs, poultry, and horses',
    whatToExpect: [
      'Treatment options clearly explained before administration.',
      'Careful attention to dosing accuracy, animal welfare, and hygiene.',
      'Guidance on supportive feeding, hydration, and rest during recovery.',
      'Explicit caution on food-safety withdrawal periods where relevant.',
    ],
    whenToSeekHelp: [
      'Wounds, abscesses, infections, or acute pain.',
      'Confirmed or suspected illness requiring professional therapy.',
      'Animals struggling to recover without supportive clinical care.',
      'Whenever prescription medication advice is needed.',
    ],
    imageUrl: PHOTO_ASSETS.heroClinic,
    relatedSlugs: ['disease-examination-management', 'general-veterinary-consultations', 'on-call-veterinary-services'],
    isPublished: true,
    sortOrder: 10,
  },
  {
    slug: 'farm-visits',
    title: 'Farm Visits',
    category: 'Mobile Veterinary Care',
    summary:
      'Scheduled on-site veterinary visits across Abaita Ababiri, Entebbe, and nearby farms.',
    description:
      'On-farm visits make it practical to examine large animals, inspect poultry houses, review feeding and hygiene systems, and manage herd-wide preventive care without stressing animals with unnecessary transport.',
    animalsCovered: 'Cattle, goats, sheep, pigs, poultry flocks, and horses',
    whatToExpect: [
      'Pre-visit phone confirmation of location, animal count, and timing.',
      'On-site examination of animals, housing, water, and feed storage.',
      'Actionable herd or flock health recommendations for the farm team.',
      'Follow-up coordination by phone or scheduled return visit.',
    ],
    whenToSeekHelp: [
      'Routine herd or flock inspections and preventive planning.',
      'Animals too large, sick, or pregnant to transport safely.',
      'Setting up vaccination or deworming programs across multiple animals.',
      'Investigating recurring production or hygiene challenges.',
    ],
    imageUrl: PHOTO_ASSETS.farmVisit,
    relatedSlugs: ['cattle-healthcare', 'poultry-healthcare', 'on-call-veterinary-services'],
    isPublished: true,
    sortOrder: 11,
  },
  {
    slug: 'on-call-veterinary-services',
    title: 'On-Call Veterinary Services',
    category: 'Urgent Response',
    summary:
      'Direct phone dispatch and request submission for urgent animal health situations.',
    description:
      'When unexpected illness, injury, or birthing complications occur, prompt communication with a veterinarian matters. Call our direct lines for immediate discussion or submit an online request — note that online submissions require confirmation before dispatch.',
    animalsCovered: 'Dogs, cats, cattle, goats, sheep, pigs, poultry, and horses',
    whatToExpect: [
      'Direct phone triage to assess urgency and advise immediate safe steps.',
      'Clear confirmation of availability before any travel begins.',
      'On-site or clinic care arranged according to the animal’s condition.',
      'Practical instructions while waiting for veterinary assessment.',
    ],
    whenToSeekHelp: [
      'Difficult animal births or severe birthing complications.',
      'Injuries, heavy bleeding, fractures, or sudden collapse.',
      'Acute poisoning concerns, bloating, or severe respiratory distress.',
      'Sudden illness outbreaks in livestock or poultry flocks.',
    ],
    imageUrl: PHOTO_ASSETS.farmVisit,
    relatedSlugs: ['farm-visits', 'animal-treatment', 'cattle-healthcare'],
    isPublished: true,
    sortOrder: 12,
  },
];
