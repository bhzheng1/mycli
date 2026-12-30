#!/usr/bin/env bun
import React from "react";
import { render } from "ink";
import { Command } from "commander";
import { App } from "./ui/App.js";

const program = new Command();

program
    .name("open-cli")
    .description("Interactive AI coding CLI")
    .option("-p, --prompt <text>", "Run a single prompt")
    .parse();

const options = program.opts();
render(<App initialPrompt={options.prompt} />);
