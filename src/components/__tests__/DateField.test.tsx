import { fireEvent, render, screen } from "@testing-library/react-native";

import { DateField } from "@/components/DateField";

function renderField(props: Partial<React.ComponentProps<typeof DateField>> = {}) {
  const onChange = jest.fn();
  render(<DateField label="Date of birth" value="1990-01-01" onChange={onChange} maxDate="2026-12-02" {...props} />);
  return { onChange };
}

const openCalendar = () => fireEvent.press(screen.getByRole("button", { name: "Date of birth" }));

describe("DateField", () => {
  it("shows the chosen day in words and keeps the calendar closed until pressed", () => {
    renderField();

    expect(screen.getByText("1 Jan 1990")).toBeTruthy();
    expect(screen.queryByText("January 1990")).toBeNull();

    openCalendar();

    expect(screen.getByText("January 1990")).toBeTruthy();
  });

  it("reports the picked day as YYYY-MM-DD and closes", () => {
    const { onChange } = renderField();
    openCalendar();

    fireEvent.press(screen.getByRole("button", { name: "15 January 1990" }));

    expect(onChange).toHaveBeenCalledWith("1990-01-15");
    expect(screen.queryByText("January 1990")).toBeNull();
  });

  it("jumps to a far-away year without stepping month by month", () => {
    const { onChange } = renderField();
    openCalendar();

    fireEvent.press(screen.getByRole("button", { name: "Choose year" }));
    fireEvent.press(screen.getByRole("button", { name: "1985" }));
    fireEvent.press(screen.getByRole("button", { name: "Next month" }));
    fireEvent.press(screen.getByRole("button", { name: "Next month" }));

    expect(screen.getByText("March 1985")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "9 March 1985" }));
    expect(onChange).toHaveBeenCalledWith("1985-03-09");
  });

  it("does not let anyone pick a day after the latest allowed day", () => {
    const { onChange } = renderField({ value: "2026-12-01" });
    openCalendar();

    const tomorrow = screen.getByRole("button", { name: "3 December 2026" });
    expect(tomorrow.props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(tomorrow);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Next month" }).props.accessibilityState?.disabled).toBe(true);

    fireEvent.press(screen.getByRole("button", { name: "2 December 2026" }));
    expect(onChange).toHaveBeenCalledWith("2026-12-02");
  });

  it("lists the right number of days in a leap-year February", () => {
    renderField({ value: "2024-02-10" });
    openCalendar();

    expect(screen.getByRole("button", { name: "29 February 2024" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "30 February 2024" })).toBeNull();
  });

  it("stays on the latest allowed month when the year jump would pass it", () => {
    renderField({ value: "2025-12-15" });
    openCalendar();

    fireEvent.press(screen.getByRole("button", { name: "Choose year" }));
    fireEvent.press(screen.getByRole("button", { name: "2026" }));

    expect(screen.getByText("December 2026")).toBeTruthy();
  });

  it("closes without a change on Cancel", () => {
    const { onChange } = renderField();
    openCalendar();

    fireEvent.press(screen.getByRole("button", { name: "Cancel" }));

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByText("January 1990")).toBeNull();
  });

  it("shows an error under the field", () => {
    renderField({ error: "Pick your date of birth." });

    expect(screen.getByText("Pick your date of birth.")).toBeTruthy();
  });
});
