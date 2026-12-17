export const isLifetimePlan = (plan) => !(Number(plan?.durationInDays) > 0);

export const membershipPeriod = (plan, startDate = new Date()) => {
  if (isLifetimePlan(plan)) {
    return { startDate, endDate: null, isLifetime: true };
  }

  const endDate = new Date(startDate);
  endDate.setDate(endDate.getDate() + Number(plan.durationInDays));
  return { startDate, endDate, isLifetime: false };
};
