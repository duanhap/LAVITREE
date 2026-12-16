import { useQuery } from '@tanstack/react-query';
import { fetchAllowedMedicines, fetchCarePlanDiseases, fetchCarePlanPlants } from './carePlanApi';

const HALF_HOUR = 30 * 60_000;

/** Danh mục cây, bệnh và thuốc cho các hộp soạn kế hoạch; chỉ tải khi mở hộp. */
export function usePlanOptions(enabled: boolean) {
  const plants = useQuery({ queryKey: ['planOptions', 'plants'], queryFn: fetchCarePlanPlants, enabled, staleTime: HALF_HOUR });
  const diseases = useQuery({ queryKey: ['planOptions', 'diseases'], queryFn: fetchCarePlanDiseases, enabled, staleTime: HALF_HOUR });
  const medicines = useQuery({ queryKey: ['planOptions', 'medicines'], queryFn: fetchAllowedMedicines, enabled, staleTime: HALF_HOUR });
  return {
    plants: plants.data ?? [],
    diseases: diseases.data ?? [],
    medicines: medicines.data ?? [],
    medicinesLoading: medicines.isLoading,
  };
}
