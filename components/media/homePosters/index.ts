import desktop0 from "./desktop-0.webp";
import desktop18 from "./desktop-18.webp";
import desktop30767 from "./desktop-30-767.webp";
import desktop44667 from "./desktop-44-667.webp";
import desktop55867 from "./desktop-55-867.webp";
import desktop85867 from "./desktop-85-867.webp";
import desktop1014 from "./desktop-101-4.webp";
import desktop119867 from "./desktop-119-867.webp";
import phone0 from "./phone-0.webp";
import phone18 from "./phone-18.webp";
import phone30767 from "./phone-30-767.webp";
import phone44667 from "./phone-44-667.webp";
import phone55867 from "./phone-55-867.webp";
import phone85867 from "./phone-85-867.webp";
import phone1014 from "./phone-101-4.webp";
import phone119867 from "./phone-119-867.webp";

// Static imports ensure Next serves these from /_next/static/media/
// (production's edge rule blocks new paths under public/).
const DESKTOP_POSTERS: Record<string, string> = {
    "0": desktop0.src,
    "18": desktop18.src,
    "30.767": desktop30767.src,
    "44.667": desktop44667.src,
    "55.867": desktop55867.src,
    "85.867": desktop85867.src,
    "101.4": desktop1014.src,
    "119.867": desktop119867.src,
};

const PHONE_POSTERS: Record<string, string> = {
    "0": phone0.src,
    "18": phone18.src,
    "30.767": phone30767.src,
    "44.667": phone44667.src,
    "55.867": phone55867.src,
    "85.867": phone85867.src,
    "101.4": phone1014.src,
    "119.867": phone119867.src,
};

export function homeVideoPosterUrl(chapterStart: number, isPhone: boolean): string | null {
    const map = isPhone ? PHONE_POSTERS : DESKTOP_POSTERS;
    return map[String(chapterStart)] ?? null;
}
