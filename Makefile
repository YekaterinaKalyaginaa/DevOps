
SHELL := /bin/bash

export ANSIBLE_CONFIG := $(CURDIR)/infra/ansible/ansible.cfg

VM_NAME := devops-lab3
VM_HOST := 172.18.160.1
VM_PORT := 2222
ANSIBLE_USER := admin

CPUS := 2
MEMORY := 4G
DISK := 20G

ANSIBLE_DIR := infra/ansible
INVENTORY := $(ANSIBLE_DIR)/inventories/lab/hosts.yml
SSH_KEY := $(CURDIR)/.lab/id_ed25519
CLOUD_INIT := C:/Users/yekat/cloud-init.yaml

REMOTE = multipass.exe exec $(VM_NAME) -- sudo bash -lc

COMPOSE_FILE := /srv/quotes-scraper/app/deploy/compose.yaml

JOB_ID ?= lab-verify-001
JOB_URL ?= https://quotes.toscrape.com/
FAULT_JOB_ID ?= fault-$(shell date +%s)

.PHONY: setup provision vm-deploy run verify fault-test destroy ci

setup:
	sudo apt update
	sudo apt install -y make python3 python3-pip pipx openssh-client
	pipx install --include-deps ansible || true
	pipx ensurepath

provision:
	mkdir -p .lab $(ANSIBLE_DIR)/inventories/lab
	@if ! multipass.exe info $(VM_NAME) >/dev/null 2>&1; then \
		multipass.exe launch 24.04 --name $(VM_NAME) --cpus $(CPUS) --memory $(MEMORY) --disk $(DISK) --cloud-init "$(CLOUD_INIT)"; \
	else \
		echo "VM $(VM_NAME) already exists"; \
	fi
	multipass.exe info $(VM_NAME)
	@printf 'all:\n  children:\n    scraper_servers:\n      hosts:\n        lab_vm:\n          ansible_host: %s\n          ansible_port: %s\n          ansible_user: bootstrap\n          ansible_ssh_private_key_file: %s\n          ansible_python_interpreter: /usr/bin/python3\n' "$(VM_HOST)" "$(VM_PORT)" "$(SSH_KEY)" > $(INVENTORY)
	ansible-playbook -i $(INVENTORY) $(ANSIBLE_DIR)/playbooks/bootstrap.yml
	@sed -i 's/ansible_user: bootstrap/ansible_user: admin/' $(INVENTORY)
	ansible-playbook -i $(INVENTORY) $(ANSIBLE_DIR)/playbooks/verify.yml

vm-deploy:
	ansible-galaxy collection install -r $(ANSIBLE_DIR)/requirements.yml
	ansible-playbook -i $(INVENTORY) $(ANSIBLE_DIR)/playbooks/site.yml -e ansible_host=$(VM_HOST) -e ansible_port=$(VM_PORT) -e ansible_user=$(ANSIBLE_USER)
	ansible-playbook -i $(INVENTORY) $(ANSIBLE_DIR)/playbooks/harden.yml -e ansible_host=$(VM_HOST) -e ansible_port=$(VM_PORT) -e ansible_user=$(ANSIBLE_USER)

run:
	multipass.exe exec $(VM_NAME) -- sudo docker compose -f $(COMPOSE_FILE) up -d --build

verify:
	$(REMOTE) 'set -euo pipefail; \
	COMPOSE="docker compose -f $(COMPOSE_FILE)"; \
	echo "Starting verification job $(JOB_ID)"; \
	docker exec deploy-redis-1 redis-cli XADD jobs "*" job_id "$(JOB_ID)" url "$(JOB_URL)"; \
	for i in $$(seq 1 60); do \
		if [ -s /srv/quotes-scraper/results/$(JOB_ID).json ]; then \
			pending=$$(docker exec deploy-redis-1 redis-cli --raw XPENDING jobs scrapers | head -n1); \
			if [ "$$pending" = "0" ]; then break; fi; \
		fi; \
		sleep 2; \
	done; \
	FILE="/srv/quotes-scraper/results/$(JOB_ID).json"; \
	test -s "$$FILE"; \
	python3 -c "import json; d=json.load(open(\"$$FILE\")); assert isinstance(d,list) and len(d)>0"; \
	curl -fsS http://127.0.0.1:8080/results/$(JOB_ID).json -o /tmp/$(JOB_ID).json; \
	python3 -m json.tool /tmp/$(JOB_ID).json >/dev/null; \
	pending=$$(docker exec deploy-redis-1 redis-cli --raw XPENDING jobs scrapers | head -n1); \
	test "$$pending" = "0"; \
	if find /srv/quotes-scraper/results -name "*.tmp" -print -quit | grep -q .; then echo "Temporary files found"; exit 1; fi; \
	echo "VERIFY PASSED: JSON valid, HTTP OK, no pending jobs, no temporary files"'

fault-test:
	$(REMOTE) 'set -euo pipefail; \
	COMPOSE="docker compose -f $(COMPOSE_FILE)"; \
	FILE="/srv/quotes-scraper/results/$(FAULT_JOB_ID).json"; \
	trap "$$COMPOSE up -d scraper >/dev/null 2>&1 || true" EXIT; \
	$$COMPOSE stop scraper; \
	rm -f "$$FILE"; \
	docker exec deploy-redis-1 redis-cli XADD jobs "*" job_id "$(FAULT_JOB_ID)" url "$(JOB_URL)"; \
	echo "Simulating crash before XACK"; \
	set +e; \
	$$COMPOSE run --rm --no-deps -e CRASH_BEFORE_ACK=1 scraper; \
	rc=$$?; \
	set -e; \
	if [ "$$rc" -eq 0 ]; then echo "ERROR: expected worker crash"; exit 1; fi; \
	test -s "$$FILE"; \
	python3 -m json.tool "$$FILE" >/dev/null; \
	HASH_BEFORE=$$(sha256sum "$$FILE" | awk "{print \$$1}"); \
	pending=$$(docker exec deploy-redis-1 redis-cli --raw XPENDING jobs scrapers | head -n1); \
	test "$$pending" = "1"; \
	echo "Crash confirmed: result saved, message still pending"; \
	$$COMPOSE start scraper; \
	for i in $$(seq 1 40); do \
		pending=$$(docker exec deploy-redis-1 redis-cli --raw XPENDING jobs scrapers | head -n1); \
		if [ "$$pending" = "0" ]; then break; fi; \
		sleep 2; \
	done; \
	test "$$pending" = "0"; \
	python3 -m json.tool "$$FILE" >/dev/null; \
	HASH_AFTER=$$(sha256sum "$$FILE" | awk "{print \$$1}"); \
	test "$$HASH_BEFORE" = "$$HASH_AFTER"; \
	echo "FAULT TEST PASSED: pending job recovered, result preserved, XACK confirmed"'

destroy:
	-multipass.exe delete $(VM_NAME) --purge
	rm -rf $(ANSIBLE_DIR)/inventories/lab

ci:
	ansible-galaxy collection install -r $(ANSIBLE_DIR)/requirements.yml
	ansible-playbook -i $(ANSIBLE_DIR)/inventories/hosts.example.yml $(ANSIBLE_DIR)/playbooks/site.yml --syntax-check
	multipass.exe exec $(VM_NAME) -- bash -c 'cd /srv/quotes-scraper/app && docker compose -f deploy/compose.yaml config'

.PHONY: probe-build probe-dev probe-test
probe-build:
	npx --no-install wrangler deploy --dry-run --config wrangler.probe.jsonc

probe-dev:
	npx --no-install wrangler dev --config wrangler.probe.jsonc --ip 127.0.0.1 --port 8787

probe-test:
	curl --fail-with-body -sS --noproxy 127.0.0.1 --max-time 90 -X POST http://127.0.0.1:8787/probe

.PHONY: probe-limits
probe-limits:
	curl -sS --noproxy 127.0.0.1 --max-time 12 http://127.0.0.1:8787/limits

W := node_modules/.bin/wrangler
.PHONY: install dev lint test deploy smoke logs clean cloud-setup cloud-worker cloud-api
install:
	npm ci
dev:
	$(W) d1 execute lab-cloud-quotes -c api.jsonc --local --file schema.sql
	$(W) dev -c api.jsonc -c worker.jsonc
cloud-setup:
	bash scripts/setup.sh
cloud-worker:
	$(W) d1 execute lab-cloud-quotes -c api.jsonc --remote --file schema.sql --yes
	$(W) deploy -c worker.jsonc
cloud-api:
	$(W) deploy -c api.jsonc
deploy:
	$(MAKE) cloud-setup
	$(MAKE) cloud-worker
	$(MAKE) cloud-api
lint:
	for file in src/*.js src/*.mjs scripts/*.mjs public/*.js; do node --check $$file || exit 1; done
test:
	node --experimental-test-module-mocks --test tests/*.mjs
smoke:
	node scripts/smoke.mjs
logs:
	$(W) tail -c worker.jsonc
clean:
	rm -f .lab-db-id

.PHONY: smoke-failure
smoke-failure:
	node scripts/smoke-failure.mjs
