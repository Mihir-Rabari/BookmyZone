import type { ListParams, ResourceKind, ResourceOf } from "@/lib/api/schemas";
import { useResourceList } from "@/lib/query/hooks";

/** Active records of another resource kind, for selects and name lookups. First 100 only. */
export function useLookup<K extends ResourceKind>(kind: K, params: ListParams = { status: "active", limit: 100 }) {
  const q = useResourceList(kind, params);
  return { items: (q.data?.items ?? []) as ResourceOf<K>[], loading: q.isPending, error: q.error };
}
