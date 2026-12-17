import { PRINT_ATOM_BASE } from "./components/print/atomBase.mjs";

const config = {
  plugins: {
    "@tailwindcss/postcss": {},
    'postcss-preset-mantine': {},
    'postcss-simple-vars': {
      variables: {
        "print-base": PRINT_ATOM_BASE,
        'mantine-breakpoint-xs': '36em',
        'mantine-breakpoint-sm': '48em',
        'mantine-breakpoint-md': '62em',
        'mantine-breakpoint-lg': '75em',
        'mantine-breakpoint-xl': '88em',
      },
    },
  },
};

export default config;
