// The frame of the two login screens (/login and /login/verify): the
// hospital's header and logo, a photo of Graphic Era Hospital, the screen's
// form in a card, three reminders and a footer, in Graphic Era's navy and
// gold (theme.js, as the university's AttendX app).
//
// The photo and the logo are copies of the ones on the hospital's public site
// (geims.geu.ac.in: hospital-header-2-min.jpg, and logo-1.png resized to
// 300px wide), taken on 2026-12-16. The app serves them itself, so the login
// screen loads nothing from another site.
import { Paper, Text, ThemeIcon } from "@mantine/core";
import { IconId, IconKey, IconLogout } from "@tabler/icons-react";
import building from "../../../assets/hospital-building.jpg";
import logo from "../../../assets/geims-logo.png";
import classes from "./AuthShell.module.css";

// What the getting-started guide tells every user (docs/user-guide/getting-started.md).
const NOTES = Object.freeze([
  { Icon: IconId, title: "Use your own login", text: "Everything you record is saved under your name." },
  { Icon: IconKey, title: "Forgotten your password, or locked out?", text: "Ask IT." },
  { Icon: IconLogout, title: "On a shared computer", text: "Log out when you leave it." },
]);

export function AuthShell({ children }) {
  return (
    <div className={classes.page}>
      <header className={classes.header}>
        <img src={logo} alt="GEIMS" width={300} height={136} className={classes.logo} />
        <div className={classes.lockup}>
          <Text fw={700} size="sm" lh={1.3}>
            Graphic Era Institute of Medical Sciences
          </Text>
          <Text c="dimmed" size="xs">
            Dehradun
          </Text>
        </div>
      </header>
      <div className={classes.banner} style={{ backgroundImage: `url(${building})` }} />
      <main className={classes.content}>
        <div className={classes.caption}>
          <p className={classes.place}>Graphic Era Hospital</p>
          <p className={classes.town}>Dehradun</p>
        </div>
        <Paper className={classes.card} shadow="lg" radius="md" p="xl">
          {children}
        </Paper>
        <ul className={classes.notes}>
          {NOTES.map(({ Icon, title, text }) => (
            <li key={title} className={classes.note}>
              <ThemeIcon variant="light" color="navy" size="lg" radius="md" aria-hidden>
                <Icon size={20} stroke={1.6} />
              </ThemeIcon>
              <div>
                <Text fw={600} size="sm">
                  {title}
                </Text>
                <Text c="dimmed" size="sm">
                  {text}
                </Text>
              </div>
            </li>
          ))}
        </ul>
      </main>
      <footer className={classes.footer}>
        <span>GEIMS HIS · Hospital Information System</span>
        <span>For hospital staff only</span>
      </footer>
    </div>
  );
}
