/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Inter"', 'system-ui', '-apple-system', 'sans-serif'],
        heading: ['"Be Vietnam Pro"', '"Inter"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'Consolas', 'monospace'],
      },
      colors: {
        primary: {
          DEFAULT: "#134E4A",
          hover: "#0F3D3A",
          light: "#ECFDF5",
        },
        accent: {
          DEFAULT: "#2E6F40",
          hover: "#1E5631",
        },
        kryos: {
          obsidian: "#060B0D",
          midnight: "#0F2933",
          teal: "#134E4A",
          forest: "#2E6F40",
          mint: "#6EE7B7",
          ivory: "#F4F6F4",
        },
        momentum: {
          orange: "#134E4A",
          orangeDark: "#0F3D3A",
          darkBg: "#060B0D",
          darkCard: "#0F161A",
          lightBg: "#F4F6F4",
          lightCard: "#FFFFFF",
        }
      },
      boxShadow: {
        'momentum-card': '0 4px 16px rgba(15, 23, 42, 0.04)',
        'momentum-orange': '0 4px 12px rgba(19, 78, 74, 0.25)',
        'momentum-glass': '0 8px 24px rgba(15, 23, 42, 0.12)',
      }
    },
  },
  plugins: [],
}
