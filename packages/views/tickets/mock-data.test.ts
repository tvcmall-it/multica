// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  listPlans,
  listProjects,
  listReleases,
  listRequirements,
  listTickets,
  listVersions,
} from "./mock-data";

describe("seed test data coverage", () => {
  it("seeds 10 plans and data for every project", () => {
    const plans = listPlans();
    const projects = listProjects();
    const tickets = listTickets();
    const requirements = listRequirements();
    const versions = listVersions();
    const releases = listReleases();

    expect(plans).toHaveLength(10);
    expect(projects).toHaveLength(8);

    for (const project of projects) {
      expect(
        plans.filter((plan) => plan.projectId === project.id).length,
        `${project.name} plans`,
      ).toBeGreaterThan(0);
      expect(
        tickets.filter((ticket) => ticket.projectId === project.id).length,
        `${project.name} tickets`,
      ).toBeGreaterThan(0);
      expect(
        requirements.filter((requirement) => requirement.projectId === project.id)
          .length,
        `${project.name} requirements`,
      ).toBeGreaterThan(0);
      expect(
        versions.filter((version) => version.projectId === project.id).length,
        `${project.name} versions`,
      ).toBeGreaterThan(0);
      expect(
        releases.filter((release) => release.projectId === project.id).length,
        `${project.name} releases`,
      ).toBeGreaterThan(0);
    }
  });
});
