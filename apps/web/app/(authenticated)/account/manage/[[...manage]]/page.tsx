import { UserProfile } from "@clerk/nextjs";

export default function ManageAccountPage() {
  return (
    <section className="profile-editor" aria-label="Manage account">
      <UserProfile routing="path" path="/account/manage" />
    </section>
  );
}
