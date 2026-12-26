/**
 * Which car a lesson gets (docs/ARCHITECTURE.md §118). The search for open
 * times, booking and moving all ask here, so a time is never offered that has
 * no car. The rule itself is carsFor and carIsOut in utils/bookingRules.ts.
 */

import { Queryable, poolQueryable } from './balanceService';
import { HOLDS_ITS_TIME_SQL, carIsOut, carsFor, type BookingWindow, type Car, type HasCar } from '../utils/bookingRules';

interface CarLesson {
  id: string;
  vehicle_id: string;
  date: string;
  start_time: string;
  end_time: string;
}

/** Every car of the school that is in use, in the order they are picked. */
export const activeCars = async (tenantId: string, db: Queryable = poolQueryable): Promise<Car[]> =>
  (await db.query(
    `SELECT id, ownership_type, owner_instructor_id FROM vehicles
     WHERE tenant_id = $1 AND status = 'active' ORDER BY created_at, id`,
    [tenantId]
  )).rows;

/**
 * The lessons that hold a car, whoever teaches them, on these days (both
 * included). Without `excludeLessonId`: a lesson that is moved doesn't hold
 * its own car.
 */
async function lessonsWithCar(
  tenantId: string,
  { from, to, excludeLessonId }: { from: string; to: string; excludeLessonId?: string },
  db: Queryable
): Promise<(carId: string, date: string, window: BookingWindow) => CarLesson | undefined> {
  const { rows } = await db.query(
    `SELECT id, vehicle_id, date::text AS date, start_time, end_time FROM lessons
     WHERE tenant_id = $1 AND date >= $2 AND date <= $3 AND vehicle_id IS NOT NULL
     AND ${HOLDS_ITS_TIME_SQL}
     ${excludeLessonId ? 'AND id != $4' : ''}`,
    excludeLessonId ? [tenantId, from, to, excludeLessonId] : [tenantId, from, to]
  );
  const byCarAndDay = new Map<string, CarLesson[]>();
  for (const row of rows as CarLesson[]) {
    const key = `${row.vehicle_id}|${row.date}`;
    byCarAndDay.set(key, [...(byCarAndDay.get(key) ?? []), row]);
  }
  return (carId, date, window) => byCarAndDay.get(`${carId}|${date}`)?.find((lesson) => carIsOut(lesson, window));
}

/** The lesson that has this car at that time already. */
export const lessonInCar = async (
  tenantId: string,
  carId: string,
  date: string,
  window: BookingWindow,
  excludeLessonId: string | undefined,
  db: Queryable
): Promise<CarLesson | undefined> =>
  (await lessonsWithCar(tenantId, { from: date, to: date, excludeLessonId }, db))(carId, date, window);

/**
 * One of these cars, under the booking locks: the first that is still in use
 * and free. null: there are none to pick from, so the lesson goes without.
 * undefined: they are all out.
 */
export async function pickCar(
  tenantId: string,
  carIds: string[],
  date: string,
  window: BookingWindow,
  excludeLessonId: string | undefined,
  db: Queryable
): Promise<string | null | undefined> {
  if (carIds.length === 0) return null;
  const active = new Set((await activeCars(tenantId, db)).map((car) => car.id));
  const inCar = await lessonsWithCar(tenantId, { from: date, to: date, excludeLessonId }, db);
  return carIds.find((id) => active.has(id) && !inCar(id, date, window));
}

/**
 * For a search: whether a lesson of this instructor at that time would get a
 * car. Reads the cars and their lessons once, for the whole school and range.
 */
export async function readCarsForSearch(
  tenantId: string,
  { from, to, vehicleId, excludeLessonId }: { from: string; to: string; vehicleId?: string; excludeLessonId?: string }
): Promise<HasCar> {
  const cars = await activeCars(tenantId);
  const inCar = await lessonsWithCar(tenantId, { from, to, excludeLessonId }, poolQueryable);
  const moved = excludeLessonId
    ? (await poolQueryable.query('SELECT instructor_id, vehicle_id FROM lessons WHERE id = $1 AND tenant_id = $2', [excludeLessonId, tenantId])).rows[0]
    : undefined;
  return (instructorId, date, window) => {
    // Booking takes a car that is named as it is.
    if (vehicleId) return !inCar(vehicleId, date, window);
    const toPickFrom = carsFor(cars, instructorId, moved?.instructor_id === instructorId ? moved.vehicle_id : null);
    return toPickFrom.length === 0 || toPickFrom.some((id) => !inCar(id, date, window));
  };
}
