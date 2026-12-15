import styles from "./patok-hero-motion.module.css";

/**
 * Decorative StockPilot-inspired hero backdrop: a slow camera pull-back,
 * layered parallax drift and a soft indigo light over deep near-black.
 * Fills its nearest positioned ancestor; keep hero copy in a layer above it.
 */
export function PatokHeroMotion() {
  return (
    <div className={styles.stage} aria-hidden="true">
      <div className={styles.camera}>
        <img
          className={styles.image}
          src="/patok-hero.webp"
          alt=""
          draggable={false}
          decoding="async"
          loading="eager"
          fetchPriority="high"
        />
      </div>
      <div className={styles.light} />
      <div className={styles.scrim} />
    </div>
  );
}
