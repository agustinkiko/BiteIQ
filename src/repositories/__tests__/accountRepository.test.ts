import { accountRepository, exportFileName } from "@/repositories/accountRepository";

jest.mock("@/auth/authClient", () => ({ authClient: { getCookie: jest.fn(() => "") } }));

const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

it("reads the food sources from the server", async () => {
  const sources = [{ id: "usda", name: "USDA FoodData Central", attribution: "USDA", testData: false }];
  fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ sources }) });

  await expect(accountRepository.foodSources()).resolves.toEqual(sources);
  expect(fetchMock.mock.calls[0][0]).toBe("https://biteiq.test/api/foods/sources");
});

it("names the export file by the server's export date", () => {
  expect(exportFileName({ exportedAt: "2026-12-31T23:59:00.000Z" })).toBe("openbowl-export-2026-12-31.json");
});
