/**
 * @file ServiceCatalog.tsx
 * @description Step 1 of the Customer Booking Portal: displays the unified SME service catalog
 * with category pills, duration badges (30/60/90 mins), Philippine Peso (₱) pay-on-site rates,
 * and concise descriptions.
 *
 * Architecture Role: Client Tier — Customer View Service Selection (US-3.1).
 */

import { CheckCircle2, Clock } from "lucide-react";
import type { ServiceCategory, ServiceItem } from "@apexbook/shared";
import { formatPhp } from "../../utils/format";

/**
 * Props contract for ServiceCatalog.
 */
export interface ServiceCatalogProps {
  /** Available services loaded from GET /api/catalog. */
  services: ServiceItem[];
  /** Currently selected ServiceItem.id, or null if none chosen yet. */
  selectedServiceId: string | null;
  /** Callback invoked when the customer clicks a service card. */
  onSelectService: (serviceId: string) => void;
}

/**
 * Maps a service category to consistent Tailwind badge color classes.
 *
 * @param {ServiceCategory} category - Service classification.
 * @returns {string} Tailwind CSS class string.
 */
function getCategoryBadgeClasses(category: ServiceCategory): string {
  switch (category) {
    case "Full Package":
      return "bg-indigo-50 text-indigo-700 border-indigo-200";
    case "Express":
      return "bg-amber-50 text-amber-700 border-amber-200";
    case "Consultation":
    default:
      return "bg-sky-50 text-sky-700 border-sky-200";
  }
}

/**
 * Renders selectable service catalog cards for Step 1 of Customer View.
 *
 * @param {ServiceCatalogProps} props - Catalog list and selection handler.
 * @returns {JSX.Element} Grid of service cards.
 */
export function ServiceCatalog({
  services,
  selectedServiceId,
  onSelectService
}: ServiceCatalogProps): JSX.Element {
  return (
    <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
      <div className="flex items-center justify-between mb-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600">
            Step 1 of 3
          </span>
          <h2 className="text-base font-bold text-slate-900">Select a Service</h2>
        </div>
        <span className="text-xs text-slate-500">All rates payable on-site (₱)</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {services.map((service) => {
          const isSelected = service.id === selectedServiceId;

          return (
            <button
              key={service.id}
              type="button"
              onClick={() => onSelectService(service.id)}
              className={`text-left p-4 rounded-xl border-2 transition flex flex-col justify-between gap-3 ${
                isSelected
                  ? "border-blue-600 bg-blue-50/40 ring-2 ring-blue-100"
                  : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60"
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getCategoryBadgeClasses(
                      service.category
                    )}`}
                  >
                    {service.category}
                  </span>
                  {isSelected && (
                    <CheckCircle2 className="w-5 h-5 text-blue-600 shrink-0" aria-hidden="true" />
                  )}
                </div>

                <h3 className="text-sm font-bold text-slate-900">{service.name}</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {service.description}
                </p>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  {service.durationMinutes} mins
                </span>
                <span className="text-sm font-bold text-slate-900">
                  {formatPhp(service.pricePhp)}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
