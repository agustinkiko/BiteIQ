import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Share } from "react-native";

import { Household, householdRepository } from "@/repositories/householdRepository";
import { HouseholdScreen } from "@/screens/HouseholdScreen";
import { JoinKitchenScreen } from "@/screens/JoinKitchenScreen";
import { useInviteStore } from "@/services/inviteLink";

jest.mock("@/auth/authClient", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "jo" } } }) }
}));
jest.mock("@/repositories/householdRepository", () => ({
  ...jest.requireActual("@/repositories/householdRepository"),
  householdRepository: {
    get: jest.fn(),
    pots: jest.fn(),
    create: jest.fn(),
    createInvite: jest.fn(),
    leave: jest.fn(),
    removeMember: jest.fn(),
    previewInvite: jest.fn(),
    join: jest.fn()
  }
}));

const TOKEN = "t".repeat(43);

function kitchen(role: "owner" | "member", extra: Partial<Household> = {}): Household {
  return {
    id: "kitchen-1",
    name: "Our kitchen",
    role,
    members: [
      { userId: "jo", name: "Jo", role, joinedAt: "2026-09-01T00:00:00.000Z", isYou: true },
      { userId: "mia", name: "Mia", role: role === "owner" ? "member" : "owner", joinedAt: "2026-09-02T00:00:00.000Z", isYou: false }
    ],
    recipeCount: 2,
    openPotCount: 0,
    ...extra
  };
}

function renderScreen(Component: typeof HouseholdScreen | typeof JoinKitchenScreen, params?: Record<string, string>) {
  const navigation = { navigate: jest.fn(), goBack: jest.fn(), canGoBack: () => true };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <Component navigation={navigation as never} route={{ key: "screen", name: "Household", params } as never} />
    </QueryClientProvider>
  );
  return navigation;
}

beforeEach(() => {
  jest.clearAllMocks();
  useInviteStore.setState({ token: undefined });
  jest.mocked(householdRepository.pots).mockResolvedValue([]);
  jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" });
});

describe("Household (H1)", () => {
  it("starts a kitchen for a person who has none", async () => {
    jest.mocked(householdRepository.get).mockResolvedValue(null);
    const started = kitchen("owner", { members: [kitchen("owner").members[0]!] });
    jest.mocked(householdRepository.create).mockResolvedValue(started);
    renderScreen(HouseholdScreen);

    expect(await screen.findByText("No kitchen yet")).toBeTruthy();
    jest.mocked(householdRepository.get).mockResolvedValue(started);
    fireEvent.press(screen.getByRole("button", { name: "Start a new kitchen" }));

    expect(await screen.findByRole("button", { name: "Invite someone" })).toBeTruthy();
    expect(householdRepository.create).toHaveBeenCalledWith(expect.any(String));
  });

  it("makes a one-time invite link and shows it", async () => {
    jest.mocked(householdRepository.get).mockResolvedValue(kitchen("owner"));
    jest.mocked(householdRepository.createInvite).mockResolvedValue({ token: TOKEN, expiresAt: "2026-09-15T00:00:00.000Z" } as never);
    renderScreen(HouseholdScreen);

    expect(await screen.findByText("Invite link works once and expires in 7 days.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Invite someone" }));

    expect(await screen.findByText(new RegExp(`/join/${TOKEN}$`))).toBeTruthy();
    expect(screen.getByRole("button", { name: "Link copied" })).toBeTruthy();
  });

  it("lets the owner remove a member after a confirmation", async () => {
    jest.mocked(householdRepository.get).mockResolvedValue(kitchen("owner"));
    const smaller = kitchen("owner", { members: [kitchen("owner").members[0]!] });
    jest.mocked(householdRepository.removeMember).mockResolvedValue(smaller);
    renderScreen(HouseholdScreen);

    fireEvent.press(await screen.findByLabelText("Remove Mia from the kitchen"));
    expect(householdRepository.removeMember).not.toHaveBeenCalled();
    expect(screen.getByText("Remove Mia from the kitchen?")).toBeTruthy();
    jest.mocked(householdRepository.get).mockResolvedValue(smaller);
    fireEvent.press(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(householdRepository.removeMember).toHaveBeenCalledWith("mia"));
    await waitFor(() => expect(screen.queryByText("Mia")).toBeNull());
  });

  it("gives a member no remove buttons", async () => {
    jest.mocked(householdRepository.get).mockResolvedValue(kitchen("member"));
    renderScreen(HouseholdScreen);
    expect(await screen.findByText("Mia")).toBeTruthy();
    expect(screen.queryByLabelText(/^Remove /)).toBeNull();
  });

  it("says who becomes owner before the owner leaves, then leaves", async () => {
    jest.mocked(householdRepository.get).mockResolvedValue(kitchen("owner"));
    jest.mocked(householdRepository.leave).mockResolvedValue(undefined as never);
    renderScreen(HouseholdScreen);

    fireEvent.press(await screen.findByText("Leave kitchen"));
    expect(screen.getByText("Mia becomes the owner. Your diary stays as it is.")).toBeTruthy();
    jest.mocked(householdRepository.get).mockResolvedValue(null);
    fireEvent.press(screen.getByRole("button", { name: "Leave kitchen" }));

    await waitFor(() => expect(householdRepository.leave).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("No kitchen yet")).toBeTruthy();
  });

  it("opens a pasted invite link and refuses text that is not one", async () => {
    jest.mocked(householdRepository.get).mockResolvedValue(null);
    const navigation = renderScreen(HouseholdScreen);

    fireEvent.changeText(await screen.findByLabelText("Invite link"), "hello");
    fireEvent.press(screen.getByRole("button", { name: "Open invite" }));
    expect(screen.getByText("That is not an invite link. Paste the whole link you were sent.")).toBeTruthy();

    fireEvent.changeText(screen.getByLabelText("Invite link"), ` https://app.example.test/join/${TOKEN} `);
    fireEvent.press(screen.getByRole("button", { name: "Open invite" }));
    expect(navigation.navigate).toHaveBeenCalledWith("JoinKitchen", { token: TOKEN });
  });

  it("says kitchens need a connection when the kitchen does not load", async () => {
    jest.mocked(householdRepository.get).mockRejectedValue(new TypeError("Failed to fetch"));
    renderScreen(HouseholdScreen);
    expect(await screen.findByText("Kitchens need a connection. Check it, then try again.")).toBeTruthy();
  });
});

describe("Join a kitchen", () => {
  const preview = { kitchenName: "Our kitchen", inviterName: "Mia", memberCount: 1, recipeCount: 3, expiresAt: "2026-09-15T00:00:00.000Z" };

  it("shows who invited the person and joins with the link from the store", async () => {
    useInviteStore.setState({ token: TOKEN });
    jest.mocked(householdRepository.get).mockResolvedValue(null);
    jest.mocked(householdRepository.previewInvite).mockResolvedValue(preview);
    jest.mocked(householdRepository.join).mockResolvedValue(kitchen("member"));
    const navigation = renderScreen(JoinKitchenScreen);

    expect(await screen.findByText("Mia invited you")).toBeTruthy();
    expect(screen.getByText("Our kitchen · 1 person · 3 shared recipes")).toBeTruthy();
    expect(screen.getByText("Kitchens share recipes and pots. Never your diary, goals or weight.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Join Mia's kitchen" }));

    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith("Household"));
    expect(householdRepository.join).toHaveBeenCalledWith(TOKEN);
    expect(useInviteStore.getState().token).toBeUndefined();
  });

  it("does not let a person in a kitchen join another", async () => {
    jest.mocked(householdRepository.get).mockResolvedValue(kitchen("member", { name: "Home" }));
    jest.mocked(householdRepository.previewInvite).mockResolvedValue(preview);
    renderScreen(JoinKitchenScreen, { token: TOKEN });

    expect(await screen.findByText("You are in Home now. Leave it on the Household page before you join another kitchen.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Join Mia's kitchen" }).props.accessibilityState).toMatchObject({ disabled: true });
  });

  it("explains a used or expired link and forgets it on close", async () => {
    useInviteStore.setState({ token: TOKEN });
    jest.mocked(householdRepository.get).mockResolvedValue(null);
    jest.mocked(householdRepository.previewInvite).mockRejectedValue(new Error("This invite link has been used or has expired. Ask for a new one."));
    const navigation = renderScreen(JoinKitchenScreen);

    expect(await screen.findByText("This invite link has been used or has expired. Ask for a new one.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(useInviteStore.getState().token).toBeUndefined();
    expect(navigation.goBack).toHaveBeenCalled();
  });
});
