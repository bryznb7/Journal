export type AppearanceMode = "light" | "dark" | "system";
export type AccentColor = "green" | "blue" | "plum" | "terracotta" | "gold";
export type Settings = {
  appearanceMode: AppearanceMode;
  accentColor: AccentColor;
  birthDate: string | null;
};
