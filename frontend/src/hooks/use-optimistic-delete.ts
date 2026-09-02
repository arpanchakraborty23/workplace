import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

interface UseOptimisticDeleteOptions {
  queryKey: string[];
  deleteFn: (id: string) => Promise<unknown>;
  onSuccess?: () => void;
}

export function useOptimisticDelete({ queryKey, deleteFn, onSuccess }: UseOptimisticDeleteOptions) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => deleteFn(id),

    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey });

      const previous = queryClient.getQueryData(queryKey);

      queryClient.setQueryData(queryKey, (old: { id: string }[]) =>
        old?.filter((item) => item.id !== id) ?? []
      );

      return { previous };
    },

    onError: (_error, _id, context) => {
      queryClient.setQueryData(queryKey, context?.previous);
      toast.error("Delete failed, restored previous state");
    },

    onSettled: () => {
      queryClient.invalidateQueries({ queryKey });
      onSuccess?.();
    },
  });
}
