import { MembershipDetailScreen } from "@/features/memberships/MembershipDetailScreen";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MembershipDetailScreen id={id} />;
}
