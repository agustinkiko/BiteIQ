/**
 * The fats offered under "Cooked with?" on the portion screen. Each one is a
 * real food from the nutrition provider, so the diary shows it as its own line.
 */
export interface CookingFat {
  key: string;
  /** Short chip label. */
  label: string;
  /** Full wording for the line under the chips, as in "from 1 tsp olive oil". */
  detail: string;
  grams: string;
  /** The food's id at each provider that has it. */
  externalIds: Partial<Record<string, string>>;
  /** Guards against a provider id that now points at another food. */
  namePattern: RegExp;
}

const oliveOil = {
  externalIds: { usda: "171413", development: "olive-oil-test-food" },
  namePattern: /olive/iu,
};

export const COOKING_FATS: CookingFat[] = [
  {
    key: "olive_oil_tsp",
    label: "1 tsp oil",
    detail: "1 tsp olive oil",
    grams: "4.5",
    ...oliveOil,
  },
  {
    key: "olive_oil_tbsp",
    label: "1 tbsp oil",
    detail: "1 tbsp olive oil",
    grams: "13.5",
    ...oliveOil,
  },
  {
    key: "butter_pat",
    label: "Butter",
    detail: "1 pat of butter",
    grams: "5",
    externalIds: { usda: "173410", development: "butter-test-food" },
    namePattern: /butter/iu,
  },
];
