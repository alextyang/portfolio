import "@/components/print/atoms.css";
import "@/components/print/atoms-cache.css";
import CasePage, { generateMetadata as metadataForCase } from "../[caseStudySlug]/page";

// A concrete route gives Next a separate stylesheet entry, while metadata
// and the case renderer stay identical to the dynamic route.
const params = Promise.resolve({ caseStudySlug: "cache" });
export const generateMetadata = () => metadataForCase({ params });
export default function Page() {
    return <CasePage params={params} />;
}
