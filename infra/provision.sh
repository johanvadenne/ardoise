#!/usr/bin/env bash
# One-time hardening of a fresh Debian/Ubuntu VPS (run as root, once).
# Covers the Lot 0 infra checklist: non-root user, key-only SSH, firewall,
# fail2ban, swap. Docker itself is installed separately (see Docker's own
# install script for the target distro) before docker-compose.yml is used.
set -euo pipefail

DEPLOY_USER="${DEPLOY_USER:?DEPLOY_USER (the non-root user to create) is required}"
SSH_PUBLIC_KEY="${SSH_PUBLIC_KEY:?SSH_PUBLIC_KEY (the key that will log in as DEPLOY_USER) is required}"

if ! id -u "${DEPLOY_USER}" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "${DEPLOY_USER}"
  usermod -aG sudo "${DEPLOY_USER}"
fi

# Docker itself is installed separately; once it is, run this too:
#   usermod -aG docker "${DEPLOY_USER}"
if getent group docker >/dev/null 2>&1; then
  usermod -aG docker "${DEPLOY_USER}"
fi

install -d -m 700 -o "${DEPLOY_USER}" -g "${DEPLOY_USER}" "/home/${DEPLOY_USER}/.ssh"
# Idempotent : rejouer le provisionnement ne doit pas empiler la même clé. Un
# `authorized_keys` qui grossit à chaque exécution devient vite illisible, et
# on n'y repère plus la clé qu'on voulait retirer.
touch "/home/${DEPLOY_USER}/.ssh/authorized_keys"
if ! grep -qxF "${SSH_PUBLIC_KEY}" "/home/${DEPLOY_USER}/.ssh/authorized_keys"; then
  echo "${SSH_PUBLIC_KEY}" >>"/home/${DEPLOY_USER}/.ssh/authorized_keys"
fi
chmod 600 "/home/${DEPLOY_USER}/.ssh/authorized_keys"
chown -R "${DEPLOY_USER}:${DEPLOY_USER}" "/home/${DEPLOY_USER}/.ssh"

sed -i \
  -e 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' \
  -e 's/^#\?PermitRootLogin.*/PermitRootLogin no/' \
  /etc/ssh/sshd_config
# Les images de VPS déposent souvent leurs propres réglages dans
# `sshd_config.d/`, et un fragment l'emporte sur le fichier principal : sans ce
# contrôle, le script pourrait annoncer « mot de passe désactivé » alors qu'un
# fragment le réactive juste après. On vérifie donc la valeur **effective**.
if sshd -T 2>/dev/null | grep -qx 'passwordauthentication yes'; then
  echo "ATTENTION : l'authentification par mot de passe reste active — un fichier de /etc/ssh/sshd_config.d/ l'impose." >&2
fi
# Sur Debian 13 l'unité s'appelle `ssh`; `sshd` n'en est qu'un alias, absent de
# certaines images.
systemctl reload ssh 2>/dev/null || systemctl reload sshd

apt-get update
apt-get install -y ufw fail2ban
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

systemctl enable --now fail2ban

# 2 Go of swap: the VPS has 2 Go of RAM, a Postgres + API workload needs headroom.
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi

echo "Provisioning done. Log in as ${DEPLOY_USER} from now on; root SSH is disabled."
