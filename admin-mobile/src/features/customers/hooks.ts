import { useQuery } from "@tanstack/react-query";
import { useVenueId } from "@/lib/auth/session";
import { useApi } from "@/lib/query/hooks";
import { queryKeys } from "@/lib/query/keys";

export function useCustomerRewards(customerId: string | undefined) {
  const api = useApi();
  const venueId = useVenueId();
  return useQuery({
    queryKey: queryKeys.venue(venueId).customer(customerId ?? "").rewards,
    queryFn: ({ signal }) => api.customers.rewards(venueId, customerId!, { signal }),
    enabled: Boolean(customerId),
  });
}
