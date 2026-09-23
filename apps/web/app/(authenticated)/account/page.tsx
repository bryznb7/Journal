import { AccountPage } from "../../../features/account/account-page";

export default function AccountRoute() {
  return <AccountPage profileUrl={process.env.CLERK_USER_PROFILE_URL!} />;
}
