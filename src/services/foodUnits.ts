import { DatabaseFood, ServingOption } from "@/types/domain";

/**
 * One way to measure a food. "g" and "ml" count in that unit; every other
 * unit counts servings, such as "cup" or "breast".
 */
export type Unit = {
  servingId: string;
  /** The chip label: "g", "ml", "cup". */
  name: string;
  /** How many of this unit make one serving: 100 for the "100 g" serving, 1 for "1 cup". */
  perServing: number;
};

export function unitOf(serving: ServingOption): Unit {
  const metric = /^(\d+(?:\.\d+)?)\s?(g|ml)$/i.exec(serving.label.trim());
  return metric
    ? { servingId: serving.id, name: metric[2].toLowerCase(), perServing: Number(metric[1]) }
    : { servingId: serving.id, name: serving.label.replace(/^1\s+/, ""), perServing: 1 };
}

/**
 * One chip per unit name. Two weight servings, "100 g" and "150 g", make one
 * "g" chip. It counts in the 100 g serving when there is one, because 200 g
 * is exactly 2 of those and is not exactly 1.3333 of a 150 g serving.
 */
export function unitsOf(food: DatabaseFood): Unit[] {
  const units: Unit[] = [];
  for (const serving of food.servings) {
    const unit = unitOf(serving);
    const known = units.findIndex((other) => other.name === unit.name);
    if (known === -1) units.push(unit);
    else if (unit.perServing === 100) units[known] = unit;
  }
  return units;
}
