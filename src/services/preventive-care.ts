/**
 * Which vaccination and deworming records still call for a next dose. A later dose replaces the
 * earlier reminder; without this rule an animal stays "overdue" forever.
 */
import { sql } from 'drizzle-orm';
import { dewormings, vaccinations } from '../db/schema.ts';

export const isLatestVaccination = sql`not exists (
  select 1 from vaccinations later where later.animal_id = ${vaccinations.animalId}
    and lower(later.vaccine_name) = lower(${vaccinations.vaccineName})
    and later.date_administered > ${vaccinations.dateAdministered})`;

export const isLatestDeworming = sql`not exists (
  select 1 from dewormings later where later.animal_id = ${dewormings.animalId}
    and later.date_administered > ${dewormings.dateAdministered})`;
